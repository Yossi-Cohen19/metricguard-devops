#!/usr/bin/env python3
"""Build one lock-projected SSA helper without network or ambient caches.

The Phase 3 candidate orchestrator owns receipts and output-directory
preparation.  The authenticated carrier supplies this program, while the exact
``MG_PHASE3_SOURCE_ROOT`` supplies every engine source used by the build.  This
program emits exactly one helper artifact at the absolute path supplied by
``MG_PHASE3_HELPER_OUTPUT_PATH`` and writes one deterministic, path-redacted
build summary to stdout.
"""

from __future__ import annotations

import argparse
import hashlib
import json
import os
import re
import shutil
import stat
import subprocess
import sys
import tempfile
import tomllib
from collections.abc import Mapping, Sequence
from dataclasses import dataclass
from pathlib import Path, PurePosixPath
from typing import NoReturn
from xml.sax.saxutils import quoteattr as xml_quoteattr

HELPERS = ("go_ssa", "csharp_ssa", "java_ssa", "typescript_ssa")
ARTIFACT_BASENAMES = {
    "go_ssa": "mg-go-ssa",
    "csharp_ssa": "mg-cs-ssa",
    "java_ssa": "mg-java-ssa.jar",
    "typescript_ssa": "mg-ts-taint.js",
}
PROJECT_PATHS = {
    "go_ssa": Path("metricguard/scanners/deep_scan/go/analyzer"),
    "csharp_ssa": Path("metricguard/scanners/deep_scan/csharp"),
    "java_ssa": Path("metricguard/scanners/deep_scan/java"),
    "typescript_ssa": Path("metricguard/scanners/deep_scan/typescript"),
}
TOOL_ENVIRONMENTS = {
    "go_ssa": (("go", "MG_PHASE3_GO_EXECUTABLE"),),
    "csharp_ssa": (("dotnet", "MG_PHASE3_DOTNET_EXECUTABLE"),),
    "java_ssa": (
        ("maven", "MG_PHASE3_MAVEN_EXECUTABLE"),
        ("java", "MG_PHASE3_JAVA_EXECUTABLE"),
    ),
    "typescript_ssa": (("node", "MG_PHASE3_NODE_EXECUTABLE"),),
}
DEPENDENCY_ENVIRONMENTS = {
    "go_ssa": ("go_modcache", "MG_PHASE3_GO_MODCACHE"),
    "csharp_ssa": ("nuget_feed", "MG_PHASE3_NUGET_FEED"),
    "java_ssa": ("maven_repository", "MG_PHASE3_MAVEN_REPOSITORY"),
    "typescript_ssa": ("typescript_node_modules", "MG_PHASE3_TYPESCRIPT_NODE_MODULES"),
}

_SUPPORTED_TARGETS = {
    ("linux", "x86_64", "linux-x64"): ("linux", "amd64"),
    ("linux", "arm64", "linux-arm64"): ("linux", "arm64"),
    ("macos", "x86_64", "osx-x64"): ("darwin", "amd64"),
    ("macos", "arm64", "osx-arm64"): ("darwin", "arm64"),
}
_MACOS_DEPLOYMENT_TARGETS = {"arm64": "14.0", "x86_64": "15.0"}
_VERSION_RE = re.compile(r"^[0-9]+\.[0-9]+\.[0-9]+(?:[A-Za-z0-9.+-]*)$")
_TS_RESOLUTION_RE = re.compile(
    r"^(?:======== )?(?:Module name|Type reference directive) '.+?' "
    r"was successfully resolved to '([^']+)'",
    re.MULTILINE,
)
_SYSTEM_PATHS = (Path("/usr/bin"), Path("/bin"))
_COMMAND_TIMEOUT_SECONDS = 60 * 60
_READ_CHUNK = 1024 * 1024


class HelperBuildError(RuntimeError):
    """Raised when a helper cannot be built under the locked contract."""


def _fail(message: str) -> NoReturn:
    raise HelperBuildError(message)


@dataclass(frozen=True)
class Target:
    os_name: str
    architecture: str
    rid: str
    goos: str
    goarch: str


@dataclass(frozen=True)
class FileIdentity:
    sha256: str
    size_bytes: int

    def summary(self, *, basename: str) -> dict[str, object]:
        return {
            "basename": basename,
            "sha256": self.sha256,
            "size_bytes": self.size_bytes,
        }


@dataclass(frozen=True)
class TreeIdentity:
    sha256: str
    file_count: int
    size_bytes: int
    symlink_count: int

    def summary(self) -> dict[str, object]:
        return {
            "file_count": self.file_count,
            "sha256": self.sha256,
            "size_bytes": self.size_bytes,
            "symlink_count": self.symlink_count,
        }


def _stat_identity(value: os.stat_result) -> tuple[int, ...]:
    return (
        value.st_dev,
        value.st_ino,
        value.st_mode,
        value.st_nlink,
        value.st_size,
        value.st_mtime_ns,
        value.st_ctime_ns,
    )


def _require_absolute_path(
    raw: str,
    *,
    label: str,
    must_exist: bool = True,
    require_canonical: bool = False,
) -> Path:
    if not raw or "\x00" in raw or "\n" in raw or "\r" in raw:
        _fail(f"{label} must be a nonempty control-free absolute path")
    lexical = Path(raw)
    if not lexical.is_absolute():
        _fail(f"{label} must be an absolute path")
    path = lexical
    if must_exist:
        try:
            info = path.lstat()
        except OSError:
            _fail(f"{label} is unavailable")
        if stat.S_ISLNK(info.st_mode):
            _fail(f"{label} must not be a symlink")
        try:
            path = path.resolve(strict=True)
        except OSError:
            _fail(f"{label} cannot be resolved")
        if require_canonical and (lexical != path or raw != str(path)):
            _fail(f"{label} must be an exact canonical absolute path")
    return path


def _required_environment(environ: Mapping[str, str], name: str) -> str:
    value = environ.get(name)
    if value is None or not value:
        _fail(f"required environment variable {name} is missing")
    return value


def _canonical_epoch(environ: Mapping[str, str]) -> int:
    raw = _required_environment(environ, "SOURCE_DATE_EPOCH")
    if not raw.isdecimal() or raw != str(int(raw)) or int(raw) <= 0:
        _fail("SOURCE_DATE_EPOCH must be a canonical positive decimal integer")
    return int(raw)


def _file_identity(path: Path, *, label: str, require_nonempty: bool = True) -> FileIdentity:
    try:
        before = path.lstat()
    except OSError:
        _fail(f"{label} is unreadable")
    if stat.S_ISLNK(before.st_mode) or not stat.S_ISREG(before.st_mode):
        _fail(f"{label} must be a regular non-symlink file")
    flags = os.O_RDONLY | getattr(os, "O_CLOEXEC", 0) | getattr(os, "O_NOFOLLOW", 0)
    try:
        descriptor = os.open(path, flags)
    except OSError:
        _fail(f"{label} cannot be opened safely")
    digest = hashlib.sha256()
    size = 0
    try:
        with os.fdopen(descriptor, "rb") as stream:
            opened = os.fstat(stream.fileno())
            if not stat.S_ISREG(opened.st_mode) or _stat_identity(opened) != _stat_identity(before):
                _fail(f"{label} changed while it was opened")
            while chunk := stream.read(_READ_CHUNK):
                digest.update(chunk)
                size += len(chunk)
            after = os.fstat(stream.fileno())
            if _stat_identity(after) != _stat_identity(opened) or size != opened.st_size:
                _fail(f"{label} changed while it was read")
    except OSError:
        _fail(f"{label} cannot be read safely")
    try:
        final = path.lstat()
    except OSError:
        _fail(f"{label} disappeared after it was read")
    if _stat_identity(final) != _stat_identity(before):
        _fail(f"{label} changed while it was read")
    if require_nonempty and size == 0:
        _fail(f"{label} must not be empty")
    return FileIdentity(digest.hexdigest(), size)


def _require_directory(path: Path, *, label: str) -> Path:
    try:
        info = path.lstat()
    except OSError:
        _fail(f"{label} is unavailable")
    if stat.S_ISLNK(info.st_mode) or not stat.S_ISDIR(info.st_mode):
        _fail(f"{label} must be a non-symlink directory")
    return path


def _tree_identity(
    root: Path,
    *,
    label: str,
    allow_safe_symlinks: bool,
    excluded_top_level: frozenset[str] = frozenset(),
) -> TreeIdentity:
    """Hash a stable tree without following links or recording host paths."""

    root = _require_directory(root, label=label)
    canonical_root = root.resolve(strict=True)
    digest = hashlib.sha256()
    file_count = 0
    total_size = 0
    symlink_count = 0

    def add(*parts: str) -> None:
        for part in parts:
            digest.update(part.encode("utf-8", errors="surrogateescape"))
            digest.update(b"\0")

    def visit(directory: Path, relative: PurePosixPath) -> None:
        nonlocal file_count, total_size, symlink_count
        before = directory.lstat()
        if not stat.S_ISDIR(before.st_mode) or stat.S_ISLNK(before.st_mode):
            _fail(f"{label} changed while its tree was read")
        add("D", relative.as_posix())
        try:
            entries = sorted(os.scandir(directory), key=lambda item: os.fsencode(item.name))
        except OSError:
            _fail(f"{label} cannot be enumerated")
        for entry in entries:
            if entry.name in {".", ".."} or "/" in entry.name or "\x00" in entry.name:
                _fail(f"{label} contains an unsafe entry name")
            if relative == PurePosixPath(".") and entry.name in excluded_top_level:
                continue
            child = Path(entry.path)
            child_relative = relative / entry.name
            try:
                info = entry.stat(follow_symlinks=False)
            except OSError:
                _fail(f"{label} entry cannot be inspected")
            if stat.S_ISDIR(info.st_mode):
                visit(child, child_relative)
            elif stat.S_ISREG(info.st_mode):
                identity = _file_identity(child, label=f"{label} file", require_nonempty=False)
                add(
                    "F",
                    child_relative.as_posix(),
                    "executable" if info.st_mode & 0o111 else "nonexecutable",
                    str(identity.size_bytes),
                    identity.sha256,
                )
                file_count += 1
                total_size += identity.size_bytes
            elif stat.S_ISLNK(info.st_mode):
                if not allow_safe_symlinks:
                    _fail(f"{label} contains a forbidden symlink")
                target = os.readlink(child)
                if not target or "\x00" in target or Path(target).is_absolute():
                    _fail(f"{label} contains an unsafe symlink")
                try:
                    resolved = (child.parent / target).resolve(strict=True)
                    resolved.relative_to(canonical_root)
                except (OSError, ValueError):
                    _fail(f"{label} contains an escaping or dangling symlink")
                add("L", child_relative.as_posix(), target)
                symlink_count += 1
            else:
                _fail(f"{label} contains an unsupported special file")
        after = directory.lstat()
        if _stat_identity(after) != _stat_identity(before):
            _fail(f"{label} changed while its tree was read")

    visit(root, PurePosixPath("."))
    if file_count == 0:
        _fail(f"{label} must contain at least one regular file")
    return TreeIdentity(digest.hexdigest(), file_count, total_size, symlink_count)


def _tool_identity(path: Path, *, label: str) -> FileIdentity:
    identity = _file_identity(path, label=label)
    try:
        mode = path.lstat().st_mode
    except OSError:
        _fail(f"{label} cannot be inspected")
    if mode & 0o111 == 0:
        _fail(f"{label} is not executable")
    return identity


def _read_version(repo_root: Path) -> str:
    path = repo_root / "pyproject.toml"
    raw = _read_regular_bytes(path, label="pyproject.toml")
    try:
        document = tomllib.loads(raw.decode("utf-8"))
    except (UnicodeDecodeError, tomllib.TOMLDecodeError) as exc:
        _fail(f"pyproject.toml is malformed: {exc}")
    project = document.get("project")
    version = project.get("version") if isinstance(project, dict) else None
    if not isinstance(version, str) or not _VERSION_RE.fullmatch(version):
        _fail("pyproject.toml contains no canonical project version")
    return version


def _read_regular_bytes(path: Path, *, label: str) -> bytes:
    identity = _file_identity(path, label=label, require_nonempty=False)
    flags = os.O_RDONLY | getattr(os, "O_CLOEXEC", 0) | getattr(os, "O_NOFOLLOW", 0)
    try:
        descriptor = os.open(path, flags)
        with os.fdopen(descriptor, "rb") as stream:
            raw = stream.read()
    except OSError:
        _fail(f"{label} cannot be read")
    if len(raw) != identity.size_bytes or hashlib.sha256(raw).hexdigest() != identity.sha256:
        _fail(f"{label} changed between stable reads")
    return raw


def _target(os_name: str, architecture: str, rid: str) -> Target:
    go_target = _SUPPORTED_TARGETS.get((os_name, architecture, rid))
    if go_target is None:
        _fail("unsupported or conflicting --os/--architecture/--rid tuple")
    return Target(os_name, architecture, rid, go_target[0], go_target[1])


def _load_tools(
    helper: str,
    environ: Mapping[str, str],
) -> tuple[dict[str, Path], dict[str, FileIdentity]]:
    paths: dict[str, Path] = {}
    identities: dict[str, FileIdentity] = {}
    for name, env_name in TOOL_ENVIRONMENTS[helper]:
        path = _require_absolute_path(
            _required_environment(environ, env_name),
            label=env_name,
            require_canonical=True,
        )
        paths[name] = path
        identities[name] = _tool_identity(path, label=env_name)
    return paths, identities


def _load_dependency_root(
    helper: str,
    environ: Mapping[str, str],
) -> tuple[str, Path, TreeIdentity]:
    kind, env_name = DEPENDENCY_ENVIRONMENTS[helper]
    root = _require_absolute_path(
        _required_environment(environ, env_name),
        label=env_name,
        require_canonical=True,
    )
    identity = _tree_identity(root, label=env_name, allow_safe_symlinks=False)
    return kind, root, identity


def _load_csharp_packages_lock(
    helper: str,
    environ: Mapping[str, str],
    *,
    source_root: Path,
    dependency_root: Path,
    expected_rid: str,
) -> tuple[Path | None, FileIdentity | None]:
    if helper != "csharp_ssa":
        return None, None
    path = _require_absolute_path(
        _required_environment(environ, "MG_PHASE3_CSHARP_PACKAGES_LOCK"),
        label="MG_PHASE3_CSHARP_PACKAGES_LOCK",
        require_canonical=True,
    )
    if path.is_relative_to(source_root):
        _fail("MG_PHASE3_CSHARP_PACKAGES_LOCK must be external to the exact source root")
    if path != dependency_root / "packages.lock.json":
        _fail(
            "MG_PHASE3_CSHARP_PACKAGES_LOCK must select packages.lock.json at the "
            "verified offline NuGet bundle root"
        )
    return path, _validate_packages_lock(path, expected_rid=expected_rid)


def _copy_source(
    source: Path,
    destination: Path,
    *,
    label: str,
    expected_identity: TreeIdentity,
    excluded_top_level: frozenset[str],
) -> None:
    if (
        _tree_identity(
            source,
            label=label,
            allow_safe_symlinks=True,
            excluded_top_level=excluded_top_level,
        )
        != expected_identity
    ):
        _fail("exact helper source tree changed before the scratch copy")
    try:
        shutil.copytree(
            source,
            destination,
            symlinks=True,
            ignore=(
                lambda directory, names: excluded_top_level & frozenset(names)
                if Path(directory) == source
                else frozenset()
            ),
        )
    except OSError:
        _fail("cannot create fresh scratch source copy")
    if (
        _tree_identity(
            destination,
            label="scratch source copy",
            allow_safe_symlinks=True,
            excluded_top_level=excluded_top_level,
        )
        != expected_identity
    ):
        _fail("scratch helper source copy differs from the exact source tree")


def _remove_scratch_entry(path: Path) -> None:
    if not path.exists() and not path.is_symlink():
        return
    try:
        if path.is_symlink() or path.is_file():
            path.unlink()
        elif path.is_dir():
            shutil.rmtree(path)
        else:
            _fail("scratch source contains an unsupported generated entry")
    except OSError:
        _fail("cannot clear generated content from the scratch source")


def _minimal_path(tools: Mapping[str, Path]) -> str:
    directories: list[Path] = []
    for directory in (*(path.parent for path in tools.values()), *_SYSTEM_PATHS):
        if directory not in directories:
            directories.append(directory)
    return os.pathsep.join(str(path) for path in directories)


def _base_environment(
    *,
    scratch: Path,
    epoch: int,
    tools: Mapping[str, Path],
) -> dict[str, str]:
    home = scratch / "home"
    temporary = scratch / "tmp"
    home.mkdir(mode=0o700)
    temporary.mkdir(mode=0o700)
    return {
        "HOME": str(home),
        "LANG": "C",
        "LC_ALL": "C",
        "LOGNAME": "metricguard-builder",
        "MG_PHASE3_NETWORK_ISOLATED": "1",
        "PATH": _minimal_path(tools),
        "PYTHONHASHSEED": "0",
        "SOURCE_DATE_EPOCH": str(epoch),
        "TEMP": str(temporary),
        "TMP": str(temporary),
        "TMPDIR": str(temporary),
        "TZ": "UTC",
        "USER": "metricguard-builder",
    }


def _apply_target_environment(environment: dict[str, str], target: Target) -> dict[str, str]:
    if target.os_name == "macos":
        environment["MACOSX_DEPLOYMENT_TARGET"] = _MACOS_DEPLOYMENT_TARGETS[
            target.architecture
        ]
    return environment


def _run(argv: list[str], *, cwd: Path, env: Mapping[str, str]) -> subprocess.CompletedProcess[str]:
    try:
        completed = subprocess.run(
            argv,
            cwd=cwd,
            env=dict(env),
            check=False,
            capture_output=True,
            text=True,
            timeout=_COMMAND_TIMEOUT_SECONDS,
            shell=False,
        )
    except subprocess.TimeoutExpired:
        _fail("helper build command exceeded its isolated timeout")
    except OSError:
        _fail("helper build command could not be executed")
    if completed.returncode != 0:
        _fail(f"helper build command failed with exit status {completed.returncode}")
    return completed


def _single_artifact(search_root: Path, basename: str) -> Path:
    candidates: list[Path] = []
    for path in search_root.rglob(basename):
        try:
            info = path.lstat()
        except OSError:
            _fail("cannot inspect helper build output")
        if stat.S_ISLNK(info.st_mode) or not stat.S_ISREG(info.st_mode):
            _fail("helper build output must be a regular non-symlink file")
        candidates.append(path)
    if len(candidates) != 1:
        _fail(
            f"helper build produced {len(candidates)} artifacts named {basename!r}; expected one"
        )
    _file_identity(candidates[0], label="built helper artifact")
    return candidates[0]


def _go_build(
    *,
    project: Path,
    build_root: Path,
    version: str,
    target: Target,
    tools: Mapping[str, Path],
    dependency_root: Path,
    environment: dict[str, str],
) -> tuple[Path, list[list[str]]]:
    for name in ("mg-go-ssa", "mg-go-ssa-linux-amd64"):
        _remove_scratch_entry(project / name)
    output = build_root / ARTIFACT_BASENAMES["go_ssa"]
    gocache = build_root / "gocache"
    gocache.mkdir(mode=0o700)
    environment.update(
        {
            "CGO_ENABLED": "0",
            "GOCACHE": str(gocache),
            "GOENV": "off",
            "GOFLAGS": "",
            "GOMODCACHE": str(dependency_root),
            "GOOS": target.goos,
            "GOARCH": target.goarch,
            "GOPROXY": "off",
            "GOSUMDB": "off",
            "GOTELEMETRY": "off",
            "GOTOOLCHAIN": "local",
            "GOWORK": "off",
        }
    )
    command = [
        str(tools["go"]),
        "build",
        "-trimpath",
        "-buildvcs=false",
        "-mod=readonly",
        f"-ldflags=-s -w -X main.Version={version}",
        "-o",
        str(output),
        ".",
    ]
    _run(command, cwd=project, env=environment)
    return _single_artifact(build_root, output.name), [command]


def _strict_json_object(pairs: list[tuple[str, object]]) -> dict[str, object]:
    result: dict[str, object] = {}
    for key, value in pairs:
        if key in result:
            _fail(f"C# packages lock contains duplicate JSON key {key!r}")
        result[key] = value
    return result


def _reject_json_constant(value: str) -> NoReturn:
    _fail(f"C# packages lock contains forbidden JSON constant {value!r}")


def _valid_lock_dependency_map(value: object) -> bool:
    return (
        isinstance(value, dict)
        and bool(value)
        and all(
            isinstance(name, str)
            and bool(name)
            and isinstance(dependency, dict)
            and isinstance(dependency.get("type"), str)
            and bool(dependency["type"])
            for name, dependency in value.items()
        )
    )


def _valid_packages_lock_structure(value: object, *, expected_rid: str) -> bool:
    if not isinstance(value, dict) or type(value.get("version")) is not int:
        return False
    version = value["version"]
    if version in {1, 2}:
        dependencies = value.get("dependencies")
        if not (
            set(value) == {"version", "dependencies"}
            and isinstance(dependencies, dict)
            and bool(dependencies)
            and all(
                isinstance(target, str)
                and bool(target)
                and _valid_lock_dependency_map(target_dependencies)
                for target, target_dependencies in dependencies.items()
            )
        ):
            return False
        target_names = dependencies
    elif version == 3 and len(value) >= 2:
        target_names = {name: target for name, target in value.items() if name != "version"}
        for target_name, target in target_names.items():
            if (
                not isinstance(target_name, str)
                or not target_name
                or not isinstance(target, dict)
                or set(target) != {"framework", "dependencies"}
                or not isinstance(target.get("framework"), str)
                or not target["framework"]
                or not _valid_lock_dependency_map(target.get("dependencies"))
            ):
                return False
    else:
        return False
    return any(
        isinstance(name, str)
        and name.rpartition("/")[0]
        and name.rpartition("/")[2] == expected_rid
        for name in target_names
    )


def _validate_packages_lock(path: Path, *, expected_rid: str) -> FileIdentity:
    identity_before = _file_identity(path, label="external C# packages.lock.json")
    try:
        link_count = path.lstat().st_nlink
    except OSError:
        _fail("external C# packages.lock.json cannot be inspected")
    if link_count != 1:
        _fail("external C# packages.lock.json must have exactly one filesystem link")
    raw = _read_regular_bytes(path, label="external C# packages.lock.json")
    try:
        value = json.loads(
            raw,
            object_pairs_hook=_strict_json_object,
            parse_constant=_reject_json_constant,
        )
    except HelperBuildError:
        raise
    except (UnicodeDecodeError, ValueError, RecursionError) as exc:
        _fail(f"external C# packages.lock.json is malformed: {exc}")
    if not _valid_packages_lock_structure(value, expected_rid=expected_rid):
        _fail("external C# packages.lock.json has an invalid strict lock structure")
    identity_after = _file_identity(path, label="external C# packages.lock.json")
    if identity_after != identity_before:
        _fail("external C# packages.lock.json changed during strict validation")
    return identity_after


def _xml_tag_text(raw: bytes, tag: str, *, label: str) -> str:
    encoded_tag = re.escape(tag.encode("ascii"))
    match = re.search(rb"<" + encoded_tag + rb">\s*([^<\s][^<]*)\s*</" + encoded_tag + rb">", raw)
    if match is None:
        _fail(f"{label} lacks an exact {tag} value")
    try:
        return match.group(1).decode("utf-8").strip()
    except UnicodeDecodeError as exc:
        _fail(f"{label} contains a non-UTF-8 {tag} value: {exc}")


def _project_xml_version(path: Path, *, label: str) -> tuple[str, str]:
    raw = _read_regular_bytes(path, label=label)
    if b"<!DOCTYPE" in raw.upper() or b"<!ENTITY" in raw.upper():
        _fail(f"{label} contains forbidden XML declarations")
    return (
        _xml_tag_text(raw, "artifactId", label=label),
        _xml_tag_text(raw, "version", label=label),
    )


def _csharp_build(
    *,
    project: Path,
    build_root: Path,
    version: str,
    target: Target,
    tools: Mapping[str, Path],
    dependency_root: Path,
    packages_lock: Path,
    packages_lock_identity: FileIdentity,
    environment: dict[str, str],
) -> tuple[Path, list[list[str]]]:
    scratch_lock = project / "packages.lock.json"
    copied_lock_identity = _copy_artifact(
        packages_lock,
        scratch_lock,
        mode=0o600,
        epoch=int(environment["SOURCE_DATE_EPOCH"]),
    )
    if copied_lock_identity != packages_lock_identity:
        _fail("scratch C# packages.lock.json differs from its bound external input")
    if (
        _validate_packages_lock(scratch_lock, expected_rid=target.rid)
        != packages_lock_identity
    ):
        _fail("scratch C# packages.lock.json changed during strict validation")
    try:
        csproj = next(project.glob("*.csproj"))
    except StopIteration:
        _fail("C# helper source has no project file")
    if len(list(project.glob("*.csproj"))) != 1:
        _fail("C# helper source must contain exactly one project file")
    csproj_raw = _read_regular_bytes(csproj, label="C# project file")
    if b"<!DOCTYPE" in csproj_raw.upper() or b"<!ENTITY" in csproj_raw.upper():
        _fail("C# project file contains forbidden XML declarations")
    if _xml_tag_text(csproj_raw, "Version", label="C# project file") != version:
        _fail("C# project version differs from pyproject.toml")
    _remove_scratch_entry(project / "bin")
    _remove_scratch_entry(project / "obj")
    packages = build_root / "nuget-packages"
    http_cache = build_root / "nuget-http-cache"
    plugins_cache = build_root / "nuget-plugins-cache"
    publish = build_root / "publish"
    dotnet_home = build_root / "dotnet-home"
    for directory in (packages, http_cache, plugins_cache, publish, dotnet_home):
        directory.mkdir(mode=0o700)
    sdk_root = _require_directory(tools["dotnet"].parent / "sdk", label="locked .NET SDK root")
    sdk_versions = sorted(path for path in sdk_root.iterdir() if path.is_dir())
    if len(sdk_versions) != 1 or not _VERSION_RE.fullmatch(sdk_versions[0].name):
        _fail("locked dotnet distribution must contain exactly one canonical SDK version")
    sdk = sdk_versions[0]
    _require_directory(sdk / "Sdks", label="locked MSBuild SDK resolver root")
    (project / "global.json").write_text(
        json.dumps(
            {
                "sdk": {
                    "allowPrerelease": False,
                    "rollForward": "disable",
                    "version": sdk.name,
                }
            },
            sort_keys=True,
            separators=(",", ":"),
        )
        + "\n",
        encoding="utf-8",
    )
    for name in ("Directory.Build.props", "Directory.Build.targets", "Directory.Packages.props"):
        (project.parent / name).write_text("<Project />\n", encoding="utf-8")
    config = build_root / "NuGet.Config"
    config.write_text(
        "<?xml version=\"1.0\" encoding=\"utf-8\"?>\n"
        "<configuration>\n"
        "  <packageSources>\n"
        "    <clear />\n"
        f"    <add key=\"phase3-local\" value={xml_quoteattr(str(dependency_root))} />\n"
        "  </packageSources>\n"
        "</configuration>\n",
        encoding="utf-8",
    )
    environment.update(
        {
            "DOTNET_BUNDLE_EXTRACT_BASE_DIR": str(build_root / "dotnet-bundle"),
            "DOTNET_CLI_HOME": str(dotnet_home),
            "DOTNET_CLI_TELEMETRY_OPTOUT": "1",
            "DOTNET_MULTILEVEL_LOOKUP": "0",
            "DOTNET_NOLOGO": "1",
            "DOTNET_ROOT": str(tools["dotnet"].parent),
            "DOTNET_SKIP_FIRST_TIME_EXPERIENCE": "1",
            "MSBuildSDKsPath": str(sdk / "Sdks"),
            "NUGET_HTTP_CACHE_PATH": str(http_cache),
            "NUGET_PACKAGES": str(packages),
            "NUGET_PLUGINS_CACHE_PATH": str(plugins_cache),
        }
    )
    (build_root / "dotnet-bundle").mkdir(mode=0o700)
    restore = [
        str(tools["dotnet"]),
        "restore",
        csproj.name,
        "--locked-mode",
        "--source",
        str(dependency_root),
        "--runtime",
        target.rid,
        "--packages",
        str(packages),
        "--no-http-cache",
        "--configfile",
        str(config),
        "-p:NuGetAudit=false",
    ]
    publish_command = [
        str(tools["dotnet"]),
        "publish",
        csproj.name,
        "--configuration",
        "Release",
        "--runtime",
        target.rid,
        "--self-contained",
        "true",
        "--no-restore",
        "--output",
        str(publish),
        "-p:ContinuousIntegrationBuild=true",
        "-p:Deterministic=true",
        f"-p:PathMap={project}=/src",
    ]
    _run(restore, cwd=project, env=environment)
    _run(publish_command, cwd=project, env=environment)
    if (
        _validate_packages_lock(scratch_lock, expected_rid=target.rid)
        != packages_lock_identity
    ):
        _fail("scratch C# packages.lock.json changed during the locked build")
    return _single_artifact(publish, ARTIFACT_BASENAMES["csharp_ssa"]), [
        restore,
        publish_command,
    ]


def _java_home(java: Path) -> Path:
    if java.parent.name != "bin":
        _fail("MG_PHASE3_JAVA_EXECUTABLE must have the supported JAVA_HOME/bin/java layout")
    home = _require_directory(java.parent.parent, label="derived JAVA_HOME")
    expected = home / "bin" / "java"
    try:
        if expected.resolve(strict=True) != java:
            _fail("derived JAVA_HOME does not select the verified java executable")
    except OSError:
        _fail("derived JAVA_HOME cannot select the verified java executable")
    return home


def _java_build(
    *,
    project: Path,
    build_root: Path,
    version: str,
    tools: Mapping[str, Path],
    dependency_root: Path,
    dependency_identity: TreeIdentity,
    environment: dict[str, str],
) -> tuple[Path, list[list[str]]]:
    artifact_id, pom_version = _project_xml_version(project / "pom.xml", label="Java pom.xml")
    if artifact_id != "mg-java-ssa" or pom_version != version:
        _fail("Java artifact identity differs from the locked MetricGuard version")
    _remove_scratch_entry(project / "target")
    repository = build_root / "maven-repository"
    try:
        shutil.copytree(dependency_root, repository, symlinks=True)
    except OSError:
        _fail("cannot seed the fresh Maven repository")
    if (
        _tree_identity(
            repository,
            label="fresh Maven repository",
            allow_safe_symlinks=False,
        )
        != dependency_identity
    ):
        _fail("fresh Maven repository differs from the bound dependency tree")
    home = _java_home(tools["java"])
    project_maven_config = project / ".mvn"
    if project_maven_config.exists() or project_maven_config.is_symlink():
        _fail("Java helper source must not contain an implicit .mvn configuration")
    project_maven_config.mkdir(mode=0o700)
    environment.update(
        {
            "JAVA_HOME": str(home),
            "JAVACMD": str(tools["java"]),
            "MAVEN_OPTS": (
                f"-Djava.io.tmpdir={environment['TMPDIR']} "
                f"-Duser.home={environment['HOME']}"
            ),
            "MAVEN_BASEDIR": str(project),
            "MAVEN_SKIP_RC": "1",
            "MAVEN_USER_HOME": str(build_root / "maven-home"),
        }
    )
    (build_root / "maven-home").mkdir(mode=0o700)
    command = [
        str(tools["maven"]),
        "-o",
        f"-Dmaven.repo.local={repository}",
        "-DskipTests",
        f"-Dproject.build.outputTimestamp={environment['SOURCE_DATE_EPOCH']}",
        "package",
    ]
    _run(command, cwd=project, env=environment)
    expected = f"{artifact_id}-{pom_version}.jar"
    return _single_artifact(project / "target", expected), [command]


def _validate_typescript_resolutions(output: str, *, project: Path, node_modules: Path) -> None:
    resolved = _TS_RESOLUTION_RE.findall(output)
    if not resolved:
        _fail("TypeScript resolution trace contains no successful dependency resolution")
    dependency_resolutions = 0
    for raw in resolved:
        path = Path(raw)
        if not path.is_absolute():
            _fail("TypeScript resolution trace contains a non-absolute path")
        try:
            path = path.resolve(strict=True)
        except OSError:
            _fail("TypeScript resolution trace names an unreadable path")
        if path.is_relative_to(node_modules):
            dependency_resolutions += 1
            continue
        if not path.is_relative_to(project):
            _fail("TypeScript resolved a module outside the scratch source/dependency roots")
        relative = path.relative_to(project)
        if "node_modules" in relative.parts or path.suffix not in {".ts", ".tsx", ".mts", ".cts"}:
            _fail("TypeScript resolved an unapproved module outside the bound node_modules root")
    if dependency_resolutions == 0:
        _fail("TypeScript did not resolve any module beneath the bound node_modules root")


def _typescript_build(
    *,
    project: Path,
    build_root: Path,
    version: str,
    tools: Mapping[str, Path],
    dependency_root: Path,
    dependency_identity: TreeIdentity,
    environment: dict[str, str],
) -> tuple[Path, list[list[str]]]:
    package_path = project / "package.json"
    try:
        package = json.loads(_read_regular_bytes(package_path, label="TypeScript package.json"))
    except (UnicodeDecodeError, json.JSONDecodeError) as exc:
        _fail(f"TypeScript package.json is malformed: {exc}")
    if not isinstance(package, dict) or package.get("version") != version:
        _fail("TypeScript package version differs from pyproject.toml")
    node_modules = project / "node_modules"
    try:
        shutil.copytree(dependency_root, node_modules, symlinks=False)
    except OSError:
        _fail("cannot seed scratch TypeScript node_modules")
    copied_identity = _tree_identity(
        node_modules,
        label="scratch TypeScript node_modules",
        allow_safe_symlinks=False,
    )
    if copied_identity != dependency_identity:
        _fail("scratch TypeScript node_modules differs from the bound external dependency tree")
    tsc = node_modules / "typescript" / "bin" / "tsc"
    _file_identity(tsc, label="bound TypeScript compiler")
    for source in project.glob("*.ts"):
        _remove_scratch_entry(source.with_suffix(".js"))
    environment.update(
        {
            "NODE_PATH": str(node_modules),
            "npm_config_audit": "false",
            "npm_config_cache": str(build_root / "npm-cache"),
            "npm_config_fund": "false",
            "npm_config_offline": "true",
            "npm_config_prefix": str(build_root / "npm-prefix"),
            "npm_config_update_notifier": "false",
        }
    )
    (build_root / "npm-cache").mkdir(mode=0o700)
    (build_root / "npm-prefix").mkdir(mode=0o700)
    command = [
        str(tools["node"]),
        str(tsc),
        "--project",
        str(project / "tsconfig.json"),
        "--pretty",
        "false",
        "--traceResolution",
        "--incremental",
        "false",
    ]
    completed = _run(command, cwd=project, env=environment)
    _validate_typescript_resolutions(completed.stdout, project=project, node_modules=node_modules)
    return _single_artifact(project, ARTIFACT_BASENAMES["typescript_ssa"]), [command]


def _copy_artifact(source: Path, destination: Path, *, mode: int, epoch: int) -> FileIdentity:
    if destination.exists() or destination.is_symlink():
        _fail("MG_PHASE3_HELPER_OUTPUT_PATH must not already exist")
    source_identity = _file_identity(source, label="built helper artifact")
    read_flags = os.O_RDONLY | getattr(os, "O_CLOEXEC", 0) | getattr(os, "O_NOFOLLOW", 0)
    write_flags = (
        os.O_WRONLY
        | os.O_CREAT
        | os.O_EXCL
        | getattr(os, "O_CLOEXEC", 0)
        | getattr(os, "O_NOFOLLOW", 0)
    )
    try:
        with os.fdopen(os.open(source, read_flags), "rb") as reader:
            destination_fd = os.open(destination, write_flags, mode)
            with os.fdopen(destination_fd, "wb") as writer:
                while chunk := reader.read(_READ_CHUNK):
                    writer.write(chunk)
                writer.flush()
                os.fsync(writer.fileno())
        os.chmod(destination, mode, follow_symlinks=False)
        os.utime(destination, (epoch, epoch), follow_symlinks=False)
    except OSError:
        _unlink_published_output(destination)
        _fail("cannot publish helper artifact safely")
    output_identity = _file_identity(destination, label="published helper artifact")
    if output_identity != source_identity:
        _unlink_published_output(destination)
        _fail("published helper artifact differs from the scratch build output")
    try:
        output_info = destination.lstat()
    except OSError:
        _unlink_published_output(destination)
        _fail("cannot inspect the published helper artifact mode")
    if output_info.st_nlink != 1 or stat.S_IMODE(output_info.st_mode) != mode:
        _unlink_published_output(destination)
        _fail("published helper artifact has an unsafe link count or mode")
    return output_identity


def _unlink_published_output(path: Path) -> None:
    try:
        path.unlink(missing_ok=True)
    except OSError:
        _fail("cannot remove an invalid published helper artifact")


def _redact_argv(
    argv: Sequence[str],
    *,
    scratch: Path,
    dependency_root: Path,
    tools: Mapping[str, Path],
) -> list[str]:
    exact = {str(path): f"$TOOL/{name}" for name, path in tools.items()}
    roots = (
        (str(dependency_root), "$DEPENDENCY_ROOT"),
        (str(scratch), "$SCRATCH"),
    )
    redacted: list[str] = []
    for token in argv:
        if token in exact:
            redacted.append(exact[token])
            continue
        value = token
        for root, replacement in roots:
            value = value.replace(root, replacement)
        redacted.append(value)
    return redacted


def build_helper(
    *,
    helper: str,
    os_name: str,
    architecture: str,
    rid: str,
    output_name: str,
    environ: Mapping[str, str] | None = None,
    repo_root: Path | None = None,
) -> dict[str, object]:
    """Build one helper and return the deterministic stdout summary."""

    environment_input = os.environ if environ is None else environ
    if helper not in HELPERS or output_name != helper:
        _fail("--output-name must exactly equal the selected --helper")
    target = _target(os_name, architecture, rid)
    if environment_input.get("MG_PHASE3_NETWORK_ISOLATED") != "1":
        _fail("MG_PHASE3_NETWORK_ISOLATED must be exactly 1")
    epoch = _canonical_epoch(environment_input)
    source_root = _require_directory(
        _require_absolute_path(
            _required_environment(environment_input, "MG_PHASE3_SOURCE_ROOT"),
            label="MG_PHASE3_SOURCE_ROOT",
            require_canonical=True,
        ),
        label="MG_PHASE3_SOURCE_ROOT",
    )
    # Compatibility hook for in-process tests/callers only: it may assert the
    # environment authority, but it can never replace or redirect that authority.
    if repo_root is not None:
        expected_source_root = _require_directory(
            _require_absolute_path(
                str(repo_root),
                label="expected source root",
                require_canonical=True,
            ),
            label="expected source root",
        )
        if expected_source_root != source_root:
            _fail("expected source root differs from MG_PHASE3_SOURCE_ROOT")
    source_project = _require_directory(
        _require_absolute_path(
            str(source_root / PROJECT_PATHS[helper]),
            label=f"{helper} source project",
            require_canonical=True,
        ),
        label=f"{helper} source project",
    )
    if helper == "typescript_ssa":
        source_exclusions = frozenset({"node_modules"})
    elif helper == "csharp_ssa":
        source_exclusions = frozenset({"packages.lock.json"})
    else:
        source_exclusions = frozenset()
    source_before = _tree_identity(
        source_project,
        label=f"{helper} source tree",
        allow_safe_symlinks=True,
        excluded_top_level=source_exclusions,
    )
    version_file = source_root / "pyproject.toml"
    version_file_identity = _file_identity(version_file, label="source pyproject.toml")
    version = _read_version(source_root)
    if _file_identity(version_file, label="source pyproject.toml") != version_file_identity:
        _fail("source pyproject.toml changed while its version was bound")
    tools, tool_identities = _load_tools(helper, environment_input)
    dependency_kind, dependency_root, dependency_identity = _load_dependency_root(
        helper,
        environment_input,
    )
    packages_lock, packages_lock_identity = _load_csharp_packages_lock(
        helper,
        environment_input,
        source_root=source_root,
        dependency_root=dependency_root,
        expected_rid=target.rid,
    )
    requested_output = _require_absolute_path(
        _required_environment(environment_input, "MG_PHASE3_HELPER_OUTPUT_PATH"),
        label="MG_PHASE3_HELPER_OUTPUT_PATH",
        must_exist=False,
    )
    if requested_output.name != ARTIFACT_BASENAMES[helper]:
        _fail("MG_PHASE3_HELPER_OUTPUT_PATH has the wrong helper basename")
    parent = _require_directory(
        _require_absolute_path(
            str(requested_output.parent), label="helper output directory"
        ),
        label="helper output directory",
    )
    output = parent / requested_output.name
    if output.is_relative_to(source_root):
        _fail("helper output must be outside the exact source checkout")
    if output.is_relative_to(dependency_root):
        _fail("helper output must be outside the bound dependency root")
    if dependency_root.is_relative_to(source_root):
        _fail("pre-extracted dependency roots must be outside the exact source checkout")
    if output.exists() or output.is_symlink():
        _fail("MG_PHASE3_HELPER_OUTPUT_PATH must not already exist")

    commands: list[list[str]]
    try:
        with tempfile.TemporaryDirectory(
            prefix=f".{helper}-scratch-", dir=parent
        ) as temporary:
            scratch = Path(temporary)
            project = scratch / "source"
            build_root = scratch / "build"
            build_root.mkdir(mode=0o700)
            _copy_source(
                source_project,
                project,
                label=f"{helper} source tree",
                expected_identity=source_before,
                excluded_top_level=source_exclusions,
            )
            child_environment = _apply_target_environment(
                _base_environment(scratch=scratch, epoch=epoch, tools=tools),
                target,
            )
            if helper == "go_ssa":
                artifact, commands = _go_build(
                    project=project,
                    build_root=build_root,
                    version=version,
                    target=target,
                    tools=tools,
                    dependency_root=dependency_root,
                    environment=child_environment,
                )
            elif helper == "csharp_ssa":
                if packages_lock is None or packages_lock_identity is None:
                    _fail("internal C# packages lock binding is absent")
                artifact, commands = _csharp_build(
                    project=project,
                    build_root=build_root,
                    version=version,
                    target=target,
                    tools=tools,
                    dependency_root=dependency_root,
                    packages_lock=packages_lock,
                    packages_lock_identity=packages_lock_identity,
                    environment=child_environment,
                )
            elif helper == "java_ssa":
                artifact, commands = _java_build(
                    project=project,
                    build_root=build_root,
                    version=version,
                    tools=tools,
                    dependency_root=dependency_root,
                    dependency_identity=dependency_identity,
                    environment=child_environment,
                )
            else:
                artifact, commands = _typescript_build(
                    project=project,
                    build_root=build_root,
                    version=version,
                    tools=tools,
                    dependency_root=dependency_root,
                    dependency_identity=dependency_identity,
                    environment=child_environment,
                )
            output_identity = _copy_artifact(
                artifact,
                output,
                mode=0o755 if helper in {"go_ssa", "csharp_ssa"} else 0o644,
                epoch=epoch,
            )
            redacted_commands = [
                _redact_argv(
                    command,
                    scratch=scratch,
                    dependency_root=dependency_root,
                    tools=tools,
                )
                for command in commands
            ]
    except HelperBuildError:
        _unlink_published_output(output)
        raise
    except OSError:
        _unlink_published_output(output)
        _fail("scratch helper build failed during an isolated filesystem operation")

    try:
        source_after = _tree_identity(
            source_project,
            label=f"{helper} source tree",
            allow_safe_symlinks=True,
            excluded_top_level=source_exclusions,
        )
        if source_after != source_before:
            _fail("exact helper source tree changed during the scratch build")
        if _file_identity(version_file, label="source pyproject.toml") != version_file_identity:
            _fail("source pyproject.toml changed during the scratch build")
        if packages_lock is not None and packages_lock_identity is not None:
            if (
                _validate_packages_lock(packages_lock, expected_rid=target.rid)
                != packages_lock_identity
            ):
                _fail("bound external C# packages.lock.json changed during the helper build")
        dependency_after = _tree_identity(
            dependency_root,
            label=DEPENDENCY_ENVIRONMENTS[helper][1],
            allow_safe_symlinks=False,
        )
        if dependency_after != dependency_identity:
            _fail("bound dependency root changed during the helper build")
        for name, path in tools.items():
            if (
                _tool_identity(path, label=f"verified {name} executable")
                != tool_identities[name]
            ):
                _fail(f"verified {name} executable changed during the helper build")
    except HelperBuildError:
        _unlink_published_output(output)
        raise

    return {
        "commands": redacted_commands,
        "dependency_root": {
            "kind": dependency_kind,
            **dependency_identity.summary(),
        },
        "executables": {
            name: identity.summary(basename=tools[name].name)
            for name, identity in sorted(tool_identities.items())
        },
        "helper": helper,
        "output": output_identity.summary(basename=output.name),
        "source_date_epoch": epoch,
        "source_tree_sha256": source_before.sha256,
        "target": {
            "architecture": target.architecture,
            "build_environment": (
                {
                    "MACOSX_DEPLOYMENT_TARGET": _MACOS_DEPLOYMENT_TARGETS[
                        target.architecture
                    ]
                }
                if target.os_name == "macos"
                else {}
            ),
            "os": target.os_name,
            "rid": target.rid,
        },
        "version": version,
    }


def _parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--helper", choices=HELPERS, required=True)
    parser.add_argument("--os", choices=("linux", "macos"), required=True)
    parser.add_argument("--architecture", choices=("x86_64", "arm64"), required=True)
    parser.add_argument("--rid", required=True)
    parser.add_argument("--output-name", choices=HELPERS, required=True)
    return parser


def main(argv: list[str] | None = None) -> int:
    args = _parser().parse_args(argv)
    try:
        summary = build_helper(
            helper=args.helper,
            os_name=args.os,
            architecture=args.architecture,
            rid=args.rid,
            output_name=args.output_name,
        )
    except HelperBuildError as exc:
        print(f"build_post_lock_helper: {exc}", file=sys.stderr)
        return 2
    except OSError:
        print("build_post_lock_helper: isolated filesystem operation failed", file=sys.stderr)
        return 2
    print(json.dumps(summary, sort_keys=True, separators=(",", ":")))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
