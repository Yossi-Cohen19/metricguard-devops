#!/usr/bin/env python3
"""F4 — COMPILED-WHEEL ASSEMBLY (Phase 3, Pre-Launch Final campaign).

Packages an ALREADY-COMPILED full-surface component tree into a real PEP 427
platform wheel. Performs **zero compilation** — it only stages files that a
prior ``scripts/factory/f0_counted_run.py`` run produced and writes the wheel
metadata (``METADATA`` / ``WHEEL`` / ``RECORD`` / ``entry_points.txt``).

Context (see
``Reports/audits/pre_launch_final/PRE_LAUNCH_FINAL_PHASE_3_COMPILER_BUILD_FACTORY_PLAN.md``
§ Phase F4): today's ``pyproject.toml`` build produces a universal
``py3-none-any`` wheel with the Go/C# compiled binaries deliberately absent
(D3.3). F4 is a SEPARATE, private-index "protected payload" wheel: a
platform-tagged (``cp311-abi3-<platform>``) wheel carrying the compiled
``.abi3.so`` tree (THIN_PUBLIC — no ``.py`` source for compiled modules,
except the DEC-F0-001 interpreted-by-policy modules which ship as plain
``.py``) plus the per-RID native helper binaries (``mg-go-ssa``,
``mg-cs-ssa``). This tool builds THAT wheel from components that already
exist on disk — it never invokes Cython/clang/dotnet itself.

Usage (darwin-arm64 example, using an f0_counted_run.py output tree)::

    python scripts/factory/wheel_assemble.py \\
        --lib-dir /Users/yossi/f4-wheel/wt-4801ac2fe-work/v3.12/lib \\
        --go-ssa-binary metricguard/scanners/deep_scan/go/analyzer/mg-go-ssa \\
        --expect-go-ssa-sha256 <64-lowerhex> \\
        --cs-ssa-binary metricguard/scanners/deep_scan/csharp/bin/Release/net10.0/osx-arm64/publish/mg-cs-ssa \\
        --expect-cs-ssa-sha256 <64-lowerhex> \\
        --expect-cs-runtime-build-paths 19 \\
        --java-helper metricguard/scanners/deep_scan/java/mg-java-ssa.jar \\
        --java-helper-sha256 <64-lowerhex> \\
        --source-date-epoch <locked-unix-seconds> \\
        --platform-tag macosx_14_0_arm64 \\
        --engine-sha 4801ac2fe7a7c9ab1fa784021068b1314f677845 \\
        --f0-manifest <evidence>/FULL_SURFACE_MANIFEST.json \\
        --f0-report <evidence>/F0_COUNTED_REPORT.json \\
        --f0-build-version 3.12 \\
        --artifact-input-lock <evidence>/ARTIFACT_INPUT_LOCK.json \\
        --artifact-input-lock-file-sha256 <externally-frozen-64-lowerhex> \\
        --f0-post-lock-receipt <evidence>/POST_LOCK_F0_PRODUCTION_OUTPUT.json \\
        --post-lock-helper-output-receipt <target>/post-lock-helper-output-receipt.json \\
        --rulepack <evidence>/metricguard-release.mgrules \\
        --evidence-json <evidence>/wheel_assembly.json \\
        --out-dir dist/f4
"""
from __future__ import annotations

import argparse
import csv
import fnmatch
import hashlib
import io
import json
import os
import re
import shutil
import stat
import subprocess
import sys
import tempfile
import tomllib
import zipfile
from base64 import urlsafe_b64encode
from dataclasses import dataclass
from pathlib import Path, PurePosixPath
from typing import Any, NoReturn

if __package__:
    from .artifact_input_lock import (
        SCHEMA_VERSION as ARTIFACT_INPUT_LOCK_SCHEMA_VERSION,
    )
    from .artifact_input_lock import ArtifactInputLockError, verify_lock
    from .compile_policy import CompilePolicy, CompilePolicyError, load_compile_policy
    from .native_artifact_identity import (
        SHA256_RE,
        SUPPORTED_PLATFORM_TARGETS,
        NativeArtifactError,
        inspect_native_artifact,
        sha256_file,
        validate_expected_sha256,
    )
    from .sanitize_java_helper import (
        JavaHelperSanitizationError,
        sanitize_java_helper,
        verify_sanitized_java_output,
    )
    from .sanitize_native_build_paths import (
        SanitizationError,
        sanitize_native_build_paths,
    )
else:  # Direct ``python scripts/factory/wheel_assemble.py`` execution.
    from artifact_input_lock import (  # type: ignore[import-not-found]
        SCHEMA_VERSION as ARTIFACT_INPUT_LOCK_SCHEMA_VERSION,
    )
    from artifact_input_lock import (  # type: ignore[import-not-found]
        ArtifactInputLockError,
        verify_lock,
    )
    from compile_policy import CompilePolicy, CompilePolicyError, load_compile_policy
    from native_artifact_identity import (
        SHA256_RE,
        SUPPORTED_PLATFORM_TARGETS,
        NativeArtifactError,
        inspect_native_artifact,
        sha256_file,
        validate_expected_sha256,
    )
    from sanitize_java_helper import (
        JavaHelperSanitizationError,
        sanitize_java_helper,
        verify_sanitized_java_output,
    )
    from sanitize_native_build_paths import SanitizationError, sanitize_native_build_paths

REPO_ROOT = Path(__file__).resolve().parents[2]
_STRIP_FLAGS = ("-S", "-x")
_ENGINE_SHA_RE = re.compile(r"^[0-9a-f]{40}$")
_SAFE_RECEIPT_ID_RE = re.compile(r"^[A-Za-z0-9][A-Za-z0-9._+-]{0,199}$")
_F0_BUILD_VERSIONS = frozenset({"3.11", "3.12", "3.13"})
_RELEASE_MODULE_COUNT = 150
_MAX_JSON_BYTES = 32 * 1024 * 1024
_HELPER_NAMES = ("go_ssa", "csharp_ssa", "java_ssa", "typescript_ssa")
_HELPER_BASENAMES = {
    "go_ssa": "mg-go-ssa",
    "csharp_ssa": "mg-cs-ssa",
    "java_ssa": "mg-java-ssa.jar",
    "typescript_ssa": "mg-ts-taint.js",
}
_JAVA_HELPER_RELPATH = "scanners/deep_scan/java/mg-java-ssa.jar"
_JAVA_RETAINED_NATIVE_PATHS = frozenset(
    {
        "com/sun/jna/darwin-aarch64/libjnidispatch.jnilib",
        "com/sun/jna/darwin-x86-64/libjnidispatch.jnilib",
        "com/sun/jna/linux-aarch64/libjnidispatch.so",
        "com/sun/jna/linux-x86-64/libjnidispatch.so",
    }
)
_STAMPED_SOURCE_PATHS = frozenset(
    {
        "metricguard/core/rulepack.py",
        "metricguard/core/_build_info.py",
    }
)


def _die(msg: str) -> NoReturn:
    print(f"[wheel-assemble] FATAL: {msg}", file=sys.stderr)
    raise SystemExit(2)


def _sha256_hex(data: bytes) -> str:
    return hashlib.sha256(data).hexdigest()


def _canonical_payload_sha256(value: dict[str, Any]) -> str:
    data = json.dumps(
        value,
        sort_keys=True,
        separators=(",", ":"),
        ensure_ascii=False,
    ).encode("utf-8")
    return _sha256_hex(data)


def _compiled_lib_receipt_identity(
    plan: AssemblyPlan,
    *,
    compiled_artifacts: dict[str, dict[str, Any]],
    interpreted_paths: set[str],
) -> dict[str, Any]:
    entries: list[dict[str, Any]] = []
    for relpath, identity in sorted(compiled_artifacts.items()):
        entries.append(
            {
                "path": relpath,
                "sha256": identity.get("sha256"),
                "size_bytes": identity.get("size_bytes"),
            }
        )
    for relpath in sorted(interpreted_paths):
        snapshot = _read_file_snapshot(
            plan.lib_dir / relpath,
            label=f"F0 interpreted output {relpath}",
        )
        entries.append(
            {
                "path": relpath,
                "sha256": snapshot.sha256,
                "size_bytes": snapshot.size_bytes,
            }
        )
    entries.sort(key=lambda item: str(item["path"]))
    return {
        "path": "lib",
        "sha256": _canonical_payload_sha256({"entries": entries}),
        "file_count": len(entries),
        "size_bytes": sum(int(item["size_bytes"]) for item in entries),
    }


def _assembler_identity() -> dict[str, str]:
    path = Path(__file__).resolve()
    return {"path": str(path), "sha256": _sha256_hex(path.read_bytes())}


def _receipt_classification(plan: AssemblyPlan) -> dict[str, object]:
    """Return the non-ambiguous release eligibility fields for a receipt."""

    return {
        "receipt_kind": "PROTECTED_WHEEL_ASSEMBLY_RECEIPT",
        "rehearsal": plan.rehearsal,
        "release_eligible": not plan.rehearsal,
    }


def _record_hash(data: bytes) -> str:
    digest = hashlib.sha256(data).digest()
    return "sha256=" + urlsafe_b64encode(digest).rstrip(b"=").decode("ascii")


def _wheel_component(value: str) -> str:
    # PEP 427 wheel-filename escaping: any run of -_. becomes a single "_".
    return re.sub(r"[-_.]+", "_", value)


def _load_project_metadata() -> dict:
    with open(REPO_ROOT / "pyproject.toml", "rb") as fh:
        return tomllib.load(fh)["project"]


def _metadata_text(meta: dict) -> str:
    lines = [
        "Metadata-Version: 2.1",
        f"Name: {meta['name']}",
        f"Version: {meta['version']}",
    ]
    if meta.get("description"):
        lines.append(f"Summary: {meta['description']}")
    lines.append(f"Requires-Python: {meta['requires-python']}")
    license_text = (meta.get("license") or {}).get("text")
    if license_text:
        lines.append(f"License: {license_text}")
    for kw in meta.get("keywords", []):
        lines.append(f"Keywords: {kw}")
    for cls in meta.get("classifiers", []):
        lines.append(f"Classifier: {cls}")
    for k, v in meta.get("urls", {}).items():
        lines.append(f"Project-URL: {k}, {v}")
    for dep in meta.get("dependencies", []):
        lines.append(f"Requires-Dist: {dep}")
    for extra, deps in meta.get("optional-dependencies", {}).items():
        lines.append(f"Provides-Extra: {extra}")
        for dep in deps:
            lines.append(f'Requires-Dist: {dep}; extra == "{extra}"')
    lines.append("Description-Content-Type: text/markdown")
    readme = REPO_ROOT / meta.get("readme", "README.md")
    body = readme.read_text(encoding="utf-8") if readme.exists() else ""
    return "\n".join(lines) + "\n\n" + body


@dataclass
class AssemblyPlan:
    lib_dir: Path
    out_dir: Path
    python_tag: str
    abi_tag: str
    platform_tag: str
    go_ssa_binary: Path | None
    cs_ssa_binary: Path | None
    engine_sha: str
    name: str
    version: str
    expect_module_count: int
    compile_policy: CompilePolicy
    expect_go_ssa_sha256: str | None = None
    expect_cs_ssa_sha256: str | None = None
    java_helper: Path | None = None
    java_helper_sha256: str | None = None
    expect_cs_runtime_build_paths: int | None = None
    source_date_epoch: int | None = None
    rulepack: Path | None = None
    no_strip: bool = False
    rehearsal: bool = False
    f0_manifest: Path | None = None
    f0_report: Path | None = None
    f0_build_version: str | None = None
    artifact_input_lock: Path | None = None
    artifact_input_lock_file_sha256: str | None = None
    f0_post_lock_receipt: Path | None = None
    post_lock_helper_output_receipt: Path | None = None
    typescript_helper: Path | None = None
    typescript_helper_sha256: str | None = None


class _DuplicateJsonKeyError(ValueError):
    """Internal marker for strict JSON duplicate-key rejection."""


@dataclass(frozen=True)
class _FileSnapshot:
    """Bytes and filesystem identity observed through one no-follow descriptor."""

    path: Path
    data: bytes
    sha256: str
    size_bytes: int
    device: int
    inode: int
    mode: int


def _read_file_snapshot(
    path: Path,
    *,
    label: str,
    maximum_bytes: int | None = None,
) -> _FileSnapshot:
    candidate = path.absolute()
    try:
        initial = candidate.lstat()
    except OSError as exc:
        _die(f"cannot inspect {label} {candidate}: {exc}")
    if (
        stat.S_ISLNK(initial.st_mode)
        or not stat.S_ISREG(initial.st_mode)
        or initial.st_nlink != 1
    ):
        _die(f"{label} must be a single-link regular non-symlink file: {candidate}")
    if maximum_bytes is not None and initial.st_size > maximum_bytes:
        _die(f"{label} exceeds the {maximum_bytes}-byte input limit")
    flags = os.O_RDONLY
    if hasattr(os, "O_NOFOLLOW"):
        flags |= os.O_NOFOLLOW
    try:
        descriptor = os.open(candidate, flags)
    except OSError as exc:
        _die(f"cannot open {label} safely {candidate}: {exc}")
    try:
        opened = os.fstat(descriptor)
        initial_identity = (
            initial.st_dev,
            initial.st_ino,
            initial.st_mode,
            initial.st_nlink,
            initial.st_size,
            initial.st_mtime_ns,
            initial.st_ctime_ns,
        )
        opened_identity = (
            opened.st_dev,
            opened.st_ino,
            opened.st_mode,
            opened.st_nlink,
            opened.st_size,
            opened.st_mtime_ns,
            opened.st_ctime_ns,
        )
        if opened_identity != initial_identity:
            _die(f"{label} identity changed while opening {candidate}")
        chunks: list[bytes] = []
        total_bytes = 0
        while True:
            chunk = os.read(descriptor, 1024 * 1024)
            if not chunk:
                break
            chunks.append(chunk)
            total_bytes += len(chunk)
            if maximum_bytes is not None and total_bytes > maximum_bytes:
                _die(f"{label} grew beyond the {maximum_bytes}-byte input limit")
        final_fd = os.fstat(descriptor)
    finally:
        os.close(descriptor)
    try:
        final_path = candidate.lstat()
    except OSError as exc:
        _die(f"{label} disappeared while reading {candidate}: {exc}")
    final_fd_identity = (
        final_fd.st_dev,
        final_fd.st_ino,
        final_fd.st_mode,
        final_fd.st_nlink,
        final_fd.st_size,
        final_fd.st_mtime_ns,
        final_fd.st_ctime_ns,
    )
    final_path_identity = (
        final_path.st_dev,
        final_path.st_ino,
        final_path.st_mode,
        final_path.st_nlink,
        final_path.st_size,
        final_path.st_mtime_ns,
        final_path.st_ctime_ns,
    )
    if final_fd_identity != initial_identity or final_path_identity != initial_identity:
        _die(f"{label} identity changed while reading {candidate}")
    data = b"".join(chunks)
    if len(data) != final_fd.st_size or final_fd.st_size != final_path.st_size:
        _die(f"{label} size changed while reading {candidate}")
    return _FileSnapshot(
        path=candidate,
        data=data,
        sha256=_sha256_hex(data),
        size_bytes=len(data),
        device=final_path.st_dev,
        inode=final_path.st_ino,
        mode=final_path.st_mode,
    )


def _strict_object(pairs: list[tuple[str, Any]]) -> dict[str, Any]:
    result: dict[str, Any] = {}
    for key, value in pairs:
        if key in result:
            raise _DuplicateJsonKeyError(f"duplicate JSON key {key!r}")
        result[key] = value
    return result


def _reject_json_constant(value: str) -> None:
    raise ValueError(f"non-standard JSON constant {value!r}")


def _load_json_object(path: Path, *, label: str) -> tuple[dict[str, Any], str]:
    try:
        snapshot = _read_file_snapshot(
            path,
            label=label,
            maximum_bytes=_MAX_JSON_BYTES,
        )
        data = snapshot.data
        value = json.loads(
            data,
            object_pairs_hook=_strict_object,
            parse_constant=_reject_json_constant,
        )
    except (
        UnicodeDecodeError,
        json.JSONDecodeError,
        _DuplicateJsonKeyError,
        ValueError,
    ) as exc:
        _die(f"{label} is not strict readable JSON: {path} ({exc})")
    if not isinstance(value, dict):
        _die(f"{label} root must be a JSON object: {path}")
    return value, _sha256_hex(data)


def _manifest_entries(manifest: dict[str, Any], plan: AssemblyPlan) -> dict[str, dict[str, Any]]:
    if manifest.get("pinned_sha") != plan.engine_sha:
        _die("F0 manifest pinned_sha does not match --engine-sha")
    file_count = manifest.get("file_count")
    if isinstance(file_count, bool) or file_count != _RELEASE_MODULE_COUNT:
        _die(f"F0 manifest file_count must be exactly {_RELEASE_MODULE_COUNT}")
    raw_entries = manifest.get("compiled_modules")
    if not isinstance(raw_entries, list) or len(raw_entries) != _RELEASE_MODULE_COUNT:
        _die(
            "F0 manifest compiled_modules must contain exactly "
            f"{_RELEASE_MODULE_COUNT} entries"
        )

    by_path: dict[str, dict[str, Any]] = {}
    modules: set[str] = set()
    for index, raw in enumerate(raw_entries):
        if not isinstance(raw, dict):
            _die(f"F0 manifest compiled_modules[{index}] must be an object")
        path = raw.get("path")
        module = raw.get("module")
        source_sha = raw.get("sha256")
        if not isinstance(path, str):
            _die(f"F0 manifest compiled_modules[{index}].path must be a string")
        pure = PurePosixPath(path)
        if (
            pure.is_absolute()
            or "\\" in path
            or any(part in {"", ".", ".."} for part in pure.parts)
            or not path.startswith("metricguard/")
            or not path.endswith(".py")
        ):
            _die(f"F0 manifest has unsafe/non-Python path: {path!r}")
        expected_module = path.removesuffix(".py").replace("/", ".")
        if module != expected_module:
            _die(
                f"F0 manifest module/path mismatch at {path}: "
                f"{module!r} != {expected_module!r}"
            )
        if not isinstance(source_sha, str) or not SHA256_RE.fullmatch(source_sha):
            _die(f"F0 manifest has invalid source sha256 for {path}")
        if path in by_path or module in modules:
            _die(f"F0 manifest contains duplicate module/path identity: {path}")
        by_path[path] = raw
        modules.add(module)
    return by_path


def _expected_compiled_path(source_path: str) -> str:
    return source_path.removesuffix(".py") + ".abi3.so"


def _git_source_entries(engine_sha: str) -> dict[str, dict[str, str]]:
    """Independently derive the exact Python source surface at the pinned SHA."""

    proc = subprocess.run(
        ["git", "-C", str(REPO_ROOT), "ls-tree", "-r", "-z", engine_sha, "--", "metricguard"],
        capture_output=True,
        check=False,
    )
    if proc.returncode != 0:
        stderr = proc.stderr.decode("utf-8", errors="replace")[:1000]
        _die(f"cannot derive source surface from git at {engine_sha}: {stderr}")
    paths: list[str] = []
    for raw_entry in proc.stdout.split(b"\0"):
        if not raw_entry:
            continue
        try:
            _metadata, raw_path = raw_entry.split(b"\t", 1)
            path = raw_path.decode("utf-8")
        except (ValueError, UnicodeDecodeError) as exc:
            _die(f"cannot parse git source-surface entry: {exc}")
        if path.endswith(".py"):
            paths.append(path)
    if len(paths) != _RELEASE_MODULE_COUNT or len(set(paths)) != len(paths):
        _die(
            f"git source surface at {engine_sha} has {len(paths)} Python paths, "
            f"expected exactly {_RELEASE_MODULE_COUNT} unique paths"
        )

    result: dict[str, dict[str, str]] = {}
    for path in sorted(paths):
        shown = subprocess.run(
            ["git", "-C", str(REPO_ROOT), "show", f"{engine_sha}:{path}"],
            capture_output=True,
            check=False,
        )
        if shown.returncode != 0:
            stderr = shown.stderr.decode("utf-8", errors="replace")[:1000]
            _die(f"cannot read git source {engine_sha}:{path}: {stderr}")
        result[path] = {
            "module": path.removesuffix(".py").replace("/", "."),
            "sha256": _sha256_hex(shown.stdout),
        }
    return result


def _require_clean_restore(value: object, *, label: str) -> None:
    if not isinstance(value, dict):
        _die(f"F0 report {label} receipt is missing")
    if value.get("embedded") is not True:
        _die(f"F0 report {label}.embedded is not exactly true")
    restore = value.get("restore")
    if not isinstance(restore, dict):
        _die(f"F0 report {label}.restore is missing")
    if restore.get("restored") is not True or restore.get("clean_after_restore") is not True:
        _die(f"F0 report {label} does not prove a clean source restore")


def _require_successful_selfchecks(
    report: dict[str, Any],
    *,
    selected_version: str,
    rehearsal: bool,
) -> None:
    builds = report.get("builds")
    if not isinstance(builds, dict):
        _die("F0 report builds must be an object")
    if any(not isinstance(version, str) for version in builds):
        _die("F0 report build-version keys must all be strings")
    if not rehearsal and set(builds) != _F0_BUILD_VERSIONS:
        _die(
            f"release F0 report build version keys {sorted(builds)} do not equal "
            f"required set {sorted(_F0_BUILD_VERSIONS)}"
        )
    built_versions = {
        version
        for version, records in builds.items()
        if isinstance(version, str) and isinstance(records, list) and records
    }
    if selected_version not in built_versions:
        _die(f"F0 report has no build records for selected Python {selected_version}")
    if not rehearsal and built_versions != _F0_BUILD_VERSIONS:
        _die(
            f"release F0 report built version set {sorted(built_versions)} does not equal "
            f"required set {sorted(_F0_BUILD_VERSIONS)}"
        )
    fields = ("pin_self_check",) if rehearsal else (
        "pin_self_check",
        "production_identity_self_check",
    )
    for field in fields:
        checks = report.get(field)
        if not isinstance(checks, dict):
            _die(f"F0 report {field} must be an object")
        expected_versions = {selected_version} if rehearsal else built_versions
        if not expected_versions.issubset(checks):
            _die(
                f"F0 report {field} lacks required version(s) "
                f"{sorted(expected_versions - set(checks))}"
            )
        if not rehearsal and set(checks) != built_versions:
            _die(
                f"F0 report {field} version set {sorted(checks)} does not equal "
                f"built version set {sorted(built_versions)}"
            )
        for version in sorted(expected_versions):
            check = checks.get(version)
            if (
                not isinstance(check, dict)
                or check.get("ok") is not True
                or isinstance(check.get("rc"), bool)
                or not isinstance(check.get("rc"), int)
                or check.get("rc") != 0
            ):
                _die(f"F0 report {field}[{version}] is not an exact successful check")


def _validate_f0_binding(plan: AssemblyPlan) -> dict[str, Any]:
    """Bind a release assembly to the exact successful F0 source/build proof."""

    if plan.f0_manifest is None or plan.f0_report is None:
        _die("protected assembly requires both --f0-manifest and --f0-report")
    if plan.rehearsal:
        if plan.f0_post_lock_receipt is not None:
            _die("--f0-post-lock-receipt is forbidden for an ineligible rehearsal")
    elif plan.f0_post_lock_receipt is None:
        _die("release assembly requires --f0-post-lock-receipt")
    manifest, manifest_sha = _load_json_object(plan.f0_manifest, label="--f0-manifest")
    report, report_sha = _load_json_object(plan.f0_report, label="--f0-report")
    entries = _manifest_entries(manifest, plan)
    git_entries = _git_source_entries(plan.engine_sha)
    if set(entries) != set(git_entries):
        _die("F0 manifest source path set differs from git at --engine-sha")
    for path in sorted(set(entries) - _STAMPED_SOURCE_PATHS):
        if (
            entries[path]["module"] != git_entries[path]["module"]
            or entries[path]["sha256"] != git_entries[path]["sha256"]
        ):
            _die(f"F0 manifest source identity differs from git for {path}")
    interpreted_paths = set(plan.compile_policy.module_paths)
    if not interpreted_paths.issubset(entries):
        _die("compile policy names paths absent from the F0 manifest")
    compiled_paths = {
        _expected_compiled_path(path) for path in entries if path not in interpreted_paths
    }

    pkg = plan.lib_dir / "metricguard"
    actual_so = {
        path.relative_to(plan.lib_dir).as_posix()
        for path in pkg.rglob("*.abi3.so")
        if path.is_file()
    }
    if actual_so != compiled_paths:
        _die(
            "lib-dir compiled .abi3.so set differs from F0 manifest minus compile policy "
            f"(missing={sorted(compiled_paths - actual_so)[:10]}, "
            f"unexpected={sorted(actual_so - compiled_paths)[:10]})"
        )
    for relpath in sorted(actual_so):
        candidate = plan.lib_dir / relpath
        if candidate.is_symlink():
            _die(f"F0 compiled artifact is a symlink: {candidate}")

    actual_py = {
        path.relative_to(plan.lib_dir).as_posix()
        for path in pkg.rglob("*.py")
        if path.is_file() and "__pycache__" not in path.parts
    }
    if actual_py != interpreted_paths:
        _die("lib-dir interpreted path set differs from the strict compile policy")
    for relpath in sorted(interpreted_paths):
        candidate = plan.lib_dir / relpath
        if candidate.is_symlink():
            _die(f"F0 interpreted artifact is a symlink: {candidate}")
        if sha256_file(candidate) != entries[relpath]["sha256"]:
            _die(f"F0 interpreted bytes differ from manifest source digest: {relpath}")

    verdict = report.get("verdict")
    if plan.rehearsal:
        if verdict not in {"PARTIAL", "GO", "GO (fixture scan deferred to orchestrator)"}:
            _die(f"rehearsal F0 report verdict is not an accepted successful shape: {verdict!r}")
    elif verdict != "GO":
        _die(f"F0 report verdict must be exactly GO, got {verdict!r}")
    for field in ("failures", "manifest_problems", "postflight_failures"):
        if report.get(field) != []:
            _die(f"F0 report {field} must be an exact empty list")
    if not plan.rehearsal and report.get("filters_active") is not False:
        _die("F0 report filters_active must be exactly false")

    git_proof = report.get("git_proof")
    if not isinstance(git_proof, dict):
        _die("F0 report git_proof must be an object")
    for field in ("full_sha", "head", "post_run_head", "pinned_sha_arg"):
        if git_proof.get(field) != plan.engine_sha:
            _die(f"F0 report git_proof.{field} does not match --engine-sha")
    for field in ("pre_run_status_porcelain_empty", "post_run_status_porcelain_empty"):
        if git_proof.get(field) is not True:
            _die(f"F0 report git_proof.{field} must be exactly true")

    summary = report.get("manifest_summary")
    if not isinstance(summary, dict):
        _die("F0 report manifest_summary must be an object")
    if summary.get("file_count") != _RELEASE_MODULE_COUNT:
        _die("F0 report manifest_summary.file_count is not exactly 150")
    summary_path = summary.get("path")
    if not isinstance(summary_path, str) or Path(summary_path).resolve() != plan.f0_manifest:
        _die("F0 report manifest_summary.path does not identify --f0-manifest")

    report_policy = report.get("compile_policy")
    expected_excluded = dict(plan.compile_policy.module_predicates)
    if not isinstance(report_policy, dict):
        _die("F0 report compile_policy must be an object")
    if report_policy.get("sha256") != plan.compile_policy.sha256:
        _die("F0 report compile-policy digest differs from --compile-policy")
    if report_policy.get("excluded") != expected_excluded:
        _die("F0 report compile-policy module set/predicates differ from --compile-policy")

    if plan.f0_build_version not in _F0_BUILD_VERSIONS:
        _die("assembly requires explicit --f0-build-version {3.11,3.12,3.13}")
    selected_version = plan.f0_build_version
    _require_successful_selfchecks(
        report,
        selected_version=selected_version,
        rehearsal=plan.rehearsal,
    )
    builds = report["builds"]
    selected_records = builds[selected_version]
    if not isinstance(selected_records, list) or len(selected_records) != _RELEASE_MODULE_COUNT:
        _die("F0 selected Python build record count is not exactly 150")
    records_by_path: dict[str, dict[str, Any]] = {}
    compiled_artifact_identities: dict[str, dict[str, Any]] = {}
    for index, raw in enumerate(selected_records):
        if not isinstance(raw, dict):
            _die(f"F0 build record {selected_version}[{index}] is not an object")
        raw_path = raw.get("path")
        if not isinstance(raw_path, str) or raw_path in records_by_path:
            _die(f"F0 build record {selected_version}[{index}] has invalid/duplicate path")
        records_by_path[raw_path] = raw
    if set(records_by_path) != set(entries):
        _die("F0 selected build source path set differs from the manifest")
    for path, entry in entries.items():
        record = records_by_path[path]
        if record.get("module") != entry["module"]:
            _die(f"F0 build module differs from manifest for {path}")
        if record.get("source_sha256") != entry["sha256"]:
            _die(f"F0 build source digest differs from manifest for {path}")
        if path in interpreted_paths:
            if record.get("status") != "interpreted-by-policy":
                _die(f"F0 build status for policy path {path} is not interpreted-by-policy")
            if record.get("policy_sha256") != plan.compile_policy.sha256:
                _die(f"F0 build policy digest differs for {path}")
            predicate = expected_excluded[entry["module"]]
            if record.get("policy_predicate") != predicate:
                _die(f"F0 build policy predicate differs for {path}")
        else:
            if record.get("status") not in {"ok", "cached"}:
                _die(f"F0 build status for compiled path {path} is not ok/cached")
            so_path = record.get("so_path")
            expected_so = plan.lib_dir / _expected_compiled_path(path)
            if not isinstance(so_path, str) or Path(so_path).resolve() != expected_so:
                _die(f"F0 build so_path does not bind the selected lib artifact for {path}")
            so_sha256 = record.get("so_sha256")
            so_bytes = record.get("so_bytes")
            if not isinstance(so_sha256, str) or not SHA256_RE.fullmatch(so_sha256):
                _die(f"F0 build so_sha256 is missing or invalid for {path}")
            if isinstance(so_bytes, bool) or not isinstance(so_bytes, int) or so_bytes <= 0:
                _die(f"F0 build so_bytes is missing or invalid for {path}")
            if record.get("so_abi3_named") is not True:
                _die(f"F0 build does not prove an abi3-named artifact for {path}")
            observed_so = _read_file_snapshot(expected_so, label=f"F0 compiled artifact {path}")
            if observed_so.sha256 != so_sha256 or observed_so.size_bytes != so_bytes:
                _die(f"F0 compiled artifact bytes differ from counted output for {path}")
            compiled_relpath = _expected_compiled_path(path)
            compiled_artifact_identities[compiled_relpath] = {
                "sha256": so_sha256,
                "size_bytes": so_bytes,
            }

    materialization = report.get("policy_materialization")
    if not isinstance(materialization, dict):
        _die("F0 report policy_materialization must be an object")
    selected_materialization = materialization.get(selected_version)
    if not isinstance(selected_materialization, dict) or selected_materialization.get("ok") is not True:
        _die("F0 selected policy materialization is absent or not successful")
    materialized_records = selected_materialization.get("modules")
    if not isinstance(materialized_records, list):
        _die("F0 selected policy materialization modules must be a list")
    materialized_by_path = {
        item.get("path"): item for item in materialized_records if isinstance(item, dict)
    }
    if set(materialized_by_path) != interpreted_paths or len(materialized_records) != len(
        interpreted_paths
    ):
        _die("F0 materialized interpreted path set differs from compile policy")
    for path in sorted(interpreted_paths):
        item = materialized_by_path[path]
        if (
            item.get("module") != entries[path]["module"]
            or item.get("policy_sha256") != plan.compile_policy.sha256
            or item.get("source_sha256") != entries[path]["sha256"]
            or item.get("sha_matches_manifest") is not True
            or not isinstance(item.get("lib_py"), str)
            or Path(item["lib_py"]).resolve() != plan.lib_dir / path
        ):
            _die(f"F0 policy materialization record is inconsistent for {path}")

    pin = report.get("pin_embed")
    _require_clean_restore(pin, label="pin_embed")
    identity = report.get("build_identity_embed")
    if not plan.rehearsal:
        _require_clean_restore(identity, label="build_identity_embed")
    assert isinstance(pin, dict)
    if pin.get("engine_build_id") != f"{plan.version}+{plan.engine_sha[:9]}":
        _die("F0 pin receipt engine_build_id differs from release identity")
    rulepack_source = entries.get("metricguard/core/rulepack.py")
    if (
        rulepack_source is None
        or rulepack_source.get("sha256") != pin.get("embedded_target_sha256")
    ):
        _die("F0 manifest rulepack source digest differs from the pin embed receipt")
    expected_identity: dict[str, object] = {
        "IS_PRODUCTION_BUILD": True,
        "ENGINE_VERSION": plan.version,
        "ENGINE_COMMIT": plan.engine_sha,
    }
    post_lock_output_record: dict[str, Any] | None = None
    if not plan.rehearsal:
        assert isinstance(identity, dict)
        lock_file_sha256 = plan.artifact_input_lock_file_sha256
        if (
            not isinstance(lock_file_sha256, str)
            or not SHA256_RE.fullmatch(lock_file_sha256)
        ):
            _die(
                "release F0 binding requires the external 64-lowerhex "
                "ARTIFACT_INPUT_LOCK file sha256"
            )
        family_id = f"mgaf-v1:{lock_file_sha256}"
        expected_identity.update(
            {
                "ARTIFACT_FAMILY_ID": family_id,
                "ARTIFACT_INPUT_LOCK_SHA256": lock_file_sha256,
            }
        )
        if (
            identity.get("record") != "BUILD_IDENTITY_EMBED_RECORD"
            or identity.get("schema_version") != 2
            or identity.get("binding_kind")
            != "EXACT_ARTIFACT_INPUT_LOCK_FILE_SHA256"
            or identity.get("target") != "metricguard/core/_build_info.py"
        ):
            _die("F0 build identity is not an exact five-field post-lock receipt")
        if identity.get("values") != expected_identity:
            _die("F0 build identity receipt differs from release artifact identity")
        build_info_source = entries.get("metricguard/core/_build_info.py")
        if (
            build_info_source is None
            or build_info_source.get("sha256") != identity.get("after_sha256")
        ):
            _die("F0 manifest build-info source digest differs from identity embed receipt")
        post_lock_output = identity.get("post_lock_output")
        payload = (
            post_lock_output.get("payload")
            if isinstance(post_lock_output, dict)
            else None
        )
        lock_reference = (
            payload.get("artifact_input_lock")
            if isinstance(payload, dict)
            else None
        )
        expected_payload_fields = {
            "candidate_only",
            "counted",
            "target",
            "replica",
            "invocation_id",
            "artifact_input_lock",
            "artifact_family_id",
            "source_date_epoch",
            "artifact_version",
            "engine_build_id",
            "build_version",
            "values",
            "source",
        }
        if (
            not isinstance(post_lock_output, dict)
            or set(post_lock_output) != {"payload", "payload_sha256"}
            or not isinstance(payload, dict)
            or set(payload) != expected_payload_fields
            or post_lock_output.get("payload_sha256")
            != _canonical_payload_sha256(payload)
            or payload.get("candidate_only") is not True
            or payload.get("counted") is not True
            or payload.get("target") != f"wheel-{plan.platform_tag}"
            or payload.get("replica") not in {"a", "b"}
            or not isinstance(payload.get("invocation_id"), str)
            or not _SAFE_RECEIPT_ID_RE.fullmatch(payload["invocation_id"])
            or not isinstance(lock_reference, dict)
            or set(lock_reference)
            != {"file_sha256", "payload_sha256", "artifact_source_commit"}
            or lock_reference.get("file_sha256") != lock_file_sha256
            or lock_reference.get("artifact_source_commit") != plan.engine_sha
            or not isinstance(lock_reference.get("payload_sha256"), str)
            or not SHA256_RE.fullmatch(lock_reference["payload_sha256"])
            or payload.get("artifact_family_id") != family_id
            or payload.get("source_date_epoch") != plan.source_date_epoch
            or payload.get("artifact_version") != plan.version
            or payload.get("values") != expected_identity
            or payload.get("source")
            != {
                "path": "metricguard/core/_build_info.py",
                "sha256": identity.get("after_sha256"),
            }
            or payload.get("engine_build_id")
            != f"{plan.version}+{plan.engine_sha[:9]}"
            or payload.get("build_version") != selected_version
        ):
            _die(
                "F0 report lacks a consistent POST_LOCK_F0_PRODUCTION_OUTPUT; "
                "pre-lock evidence cannot be assembled as a release"
            )
        assert plan.f0_post_lock_receipt is not None
        standalone_receipt, standalone_receipt_sha256 = _load_json_object(
            plan.f0_post_lock_receipt,
            label="--f0-post-lock-receipt",
        )
        if set(standalone_receipt) != {
            "record",
            "schema_version",
            "payload",
            "payload_sha256",
            "report",
            "manifest",
            "compiled_lib",
        }:
            _die("standalone post-lock F0 receipt has an unexpected schema")
        if (
            standalone_receipt.get("record") != "POST_LOCK_F0_PRODUCTION_OUTPUT"
            or standalone_receipt.get("schema_version") != 1
            or standalone_receipt.get("payload") != payload
            or standalone_receipt.get("payload_sha256")
            != post_lock_output.get("payload_sha256")
        ):
            _die(
                "standalone post-lock F0 receipt differs from the canonical payload "
                "embedded in --f0-report"
            )
        report_snapshot = _read_file_snapshot(plan.f0_report, label="final F0 report")
        manifest_snapshot = _read_file_snapshot(
            plan.f0_manifest, label="final F0 manifest"
        )
        expected_report_identity = {
            "basename": plan.f0_report.name,
            "sha256": report_snapshot.sha256,
            "size_bytes": report_snapshot.size_bytes,
        }
        expected_manifest_identity = {
            "basename": plan.f0_manifest.name,
            "sha256": manifest_snapshot.sha256,
            "size_bytes": manifest_snapshot.size_bytes,
        }
        expected_compiled_lib = _compiled_lib_receipt_identity(
            plan,
            compiled_artifacts=compiled_artifact_identities,
            interpreted_paths=interpreted_paths,
        )
        if (
            report_snapshot.sha256 != report_sha
            or manifest_snapshot.sha256 != manifest_sha
            or standalone_receipt.get("report") != expected_report_identity
            or standalone_receipt.get("manifest") != expected_manifest_identity
            or standalone_receipt.get("compiled_lib") != expected_compiled_lib
        ):
            _die("standalone post-lock F0 receipt output identities drifted")
        post_lock_output_record = {
            "record": standalone_receipt["record"],
            "schema_version": standalone_receipt["schema_version"],
            "payload": payload,
            "payload_sha256": post_lock_output["payload_sha256"],
            "report": expected_report_identity,
            "manifest": expected_manifest_identity,
            "compiled_lib": expected_compiled_lib,
            "receipt_filename": plan.f0_post_lock_receipt.name,
            "receipt_sha256": standalone_receipt_sha256,
        }
    else:
        build_info_source = entries.get("metricguard/core/_build_info.py")
        git_build_info = git_entries.get("metricguard/core/_build_info.py")
        if (
            build_info_source is None
            or git_build_info is None
            or build_info_source.get("module") != git_build_info.get("module")
            or build_info_source.get("sha256") != git_build_info.get("sha256")
        ):
            _die("rehearsal F0 build-info source differs from the unstamped git source")

    selected_pin_check = report["pin_self_check"][selected_version]
    if Path(str(selected_pin_check.get("lib_dir", ""))).resolve() != plan.lib_dir:
        _die("F0 pin self-check lib_dir does not identify --lib-dir")
    if not plan.rehearsal:
        selected_identity_check = report["production_identity_self_check"][selected_version]
        observed_receipt = selected_identity_check.get("observed")
        observed_values = (
            observed_receipt.get("observed") if isinstance(observed_receipt, dict) else None
        )
        if observed_values != expected_identity:
            _die("F0 production identity self-check observations differ from release identity")

    return {
        "manifest": {
            "filename": plan.f0_manifest.name,
            "sha256": manifest_sha,
            "pinned_sha": plan.engine_sha,
            "source_module_count": len(entries),
            "source_paths": sorted(entries),
        },
        "report": {
            "filename": plan.f0_report.name,
            "sha256": report_sha,
            "verdict": verdict,
            "selected_python_version": selected_version,
        },
        "compile_policy_sha256": plan.compile_policy.sha256,
        "compiled_paths": sorted(compiled_paths),
        "compiled_artifacts": compiled_artifact_identities,
        "interpreted_paths": sorted(interpreted_paths),
        "post_lock_production_output": post_lock_output_record,
    }


def _require_locked_file_identity(
    identity: object,
    *,
    actual_path: Path,
    expected_sha256: str,
    label: str,
) -> dict[str, Any]:
    if not isinstance(identity, dict) or identity.get("kind") != "file":
        _die(f"ARTIFACT_INPUT_LOCK {label} is not a file identity")
    locked_path_value = identity.get("path")
    if not isinstance(locked_path_value, str):
        _die(f"ARTIFACT_INPUT_LOCK {label}.path is missing")
    locked_path = Path(locked_path_value)
    if not locked_path.is_absolute():
        locked_path = REPO_ROOT / locked_path
    try:
        locked_realpath = locked_path.resolve(strict=True)
        actual_realpath = actual_path.resolve(strict=True)
        actual_size = actual_realpath.stat().st_size
    except OSError as exc:
        _die(f"cannot resolve ARTIFACT_INPUT_LOCK {label}: {exc}")
    if (
        locked_realpath != actual_realpath
        or identity.get("sha256") != expected_sha256
        or identity.get("size_bytes") != actual_size
    ):
        _die(f"ARTIFACT_INPUT_LOCK {label} differs from the selected assembly input")
    return {
        "filename": actual_realpath.name,
        "sha256": expected_sha256,
        "size_bytes": actual_size,
    }


def _locked_pre_freeze_f0_evidence(
    identity: object,
    *,
    label: str,
    selected_post_lock_path: Path,
) -> dict[str, Any]:
    """Expose verified pre-freeze provenance without treating it as output."""
    if not isinstance(identity, dict) or identity.get("kind") != "file":
        _die(f"ARTIFACT_INPUT_LOCK {label} is not a file identity")
    path_value = identity.get("path")
    digest = identity.get("sha256")
    size = identity.get("size_bytes")
    if (
        not isinstance(path_value, str)
        or not isinstance(digest, str)
        or not SHA256_RE.fullmatch(digest)
        or isinstance(size, bool)
        or not isinstance(size, int)
        or size <= 0
    ):
        _die(f"ARTIFACT_INPUT_LOCK {label} has malformed file identity fields")
    locked_path = Path(path_value)
    if not locked_path.is_absolute():
        locked_path = REPO_ROOT / locked_path
    try:
        locked_realpath = locked_path.resolve(strict=True)
    except OSError as exc:
        _die(f"cannot resolve ARTIFACT_INPUT_LOCK {label}: {exc}")
    if locked_realpath == selected_post_lock_path.resolve():
        _die(
            f"ARTIFACT_INPUT_LOCK {label} must be distinct pre-freeze evidence, "
            "not the post-lock F0 output"
        )
    return {
        "role": "pre-freeze-f0-input-evidence",
        "filename": locked_realpath.name,
        "sha256": digest,
        "size_bytes": size,
    }


def _validate_post_lock_helper_output_receipt(
    plan: AssemblyPlan,
    *,
    lock: dict[str, Any],
    target_name: str,
    target_record: dict[str, Any],
    f0_binding: dict[str, Any],
    lock_file_sha256: str,
) -> dict[str, Any]:
    """Bind all four fresh helper outputs to one counted post-freeze receipt."""

    receipt_path = plan.post_lock_helper_output_receipt
    if receipt_path is None:
        _die("release assembly requires --post-lock-helper-output-receipt")
    receipt, receipt_sha256 = _load_json_object(
        receipt_path,
        label="--post-lock-helper-output-receipt",
    )
    expected_top_keys = {
        "record",
        "schema_version",
        "candidate_only",
        "counted",
        "target",
        "replica",
        "invocation_id",
        "build_id",
        "artifact_input_lock",
        "artifact_family_id",
        "source_date_epoch",
        "artifact_version",
        "production_stamp_receipt_sha256",
        "toolchains",
        "helpers",
    }
    if set(receipt) != expected_top_keys:
        _die("post-lock helper receipt has an unexpected top-level schema")
    replica = receipt.get("replica")
    invocation_id = receipt.get("invocation_id")
    build_id = receipt.get("build_id")
    if (
        receipt.get("record") != "POST_LOCK_HELPER_OUTPUT_RECEIPT"
        or receipt.get("schema_version") != 1
        or receipt.get("candidate_only") is not True
        or receipt.get("counted") is not True
        or receipt.get("target") != target_name
        or replica not in {"a", "b"}
        or not isinstance(invocation_id, str)
        or not _SAFE_RECEIPT_ID_RE.fullmatch(invocation_id)
        or not isinstance(build_id, str)
        or not _SAFE_RECEIPT_ID_RE.fullmatch(build_id)
    ):
        _die("post-lock helper receipt is not a counted unpublished candidate")

    lock_reference = receipt.get("artifact_input_lock")
    expected_lock_reference = {
        "file_sha256": lock_file_sha256,
        "payload_sha256": lock.get("lock_sha256"),
        "artifact_source_commit": lock.get("artifact_source_commit"),
    }
    family_id = f"mgaf-v1:{lock_file_sha256}"
    if (
        not isinstance(lock_reference, dict)
        or set(lock_reference) != set(expected_lock_reference)
        or lock_reference != expected_lock_reference
        or receipt.get("artifact_family_id") != family_id
        or receipt.get("source_date_epoch") != lock.get("source_date_epoch")
        or receipt.get("artifact_version") != lock.get("artifact_version")
    ):
        _die("post-lock helper receipt binds a different ARTIFACT_INPUT_LOCK")

    production_stamp = f0_binding.get("post_lock_production_output")
    if not isinstance(production_stamp, dict):
        _die("post-lock helper receipt has no verified production-stamp peer")
    production_payload = production_stamp.get("payload")
    if not isinstance(production_payload, dict):
        _die("verified production-stamp receipt has no canonical payload")
    production_stamp_sha256 = production_stamp.get("receipt_sha256")
    if (
        receipt.get("production_stamp_receipt_sha256")
        != production_stamp_sha256
        or build_id != production_payload.get("engine_build_id")
    ):
        _die("post-lock helper receipt differs from the standalone F0 stamp receipt")

    toolchains = target_record.get("toolchains")
    if not isinstance(toolchains, list) or receipt.get("toolchains") != toolchains:
        _die("post-lock helper receipt toolchain projection differs from the lock")
    locked_helpers = target_record.get("helpers")
    receipt_helpers = receipt.get("helpers")
    if (
        not isinstance(locked_helpers, dict)
        or set(locked_helpers) != set(_HELPER_NAMES)
        or not isinstance(receipt_helpers, dict)
        or set(receipt_helpers) != set(_HELPER_NAMES)
    ):
        _die("post-lock helper receipt must bind the exact four-helper matrix")

    declared_inputs: dict[str, tuple[Path | None, str | None]] = {
        "go_ssa": (plan.go_ssa_binary, plan.expect_go_ssa_sha256),
        "csharp_ssa": (plan.cs_ssa_binary, plan.expect_cs_ssa_sha256),
        "java_ssa": (plan.java_helper, plan.java_helper_sha256),
        "typescript_ssa": (plan.typescript_helper, plan.typescript_helper_sha256),
    }
    target = SUPPORTED_PLATFORM_TARGETS[plan.platform_tag]
    helper_bindings: dict[str, dict[str, Any]] = {}
    for helper_name in _HELPER_NAMES:
        helper_receipt = receipt_helpers[helper_name]
        if not isinstance(helper_receipt, dict) or set(helper_receipt) != {
            "input_projection",
            "build_record_sha256",
            "artifact",
            "native_identity",
        }:
            _die(f"post-lock helper receipt {helper_name} schema is invalid")
        if helper_receipt.get("input_projection") != locked_helpers[helper_name]:
            _die(f"post-lock helper receipt {helper_name} input projection drifted")
        build_record_sha256 = helper_receipt.get("build_record_sha256")
        if not isinstance(build_record_sha256, str) or not SHA256_RE.fullmatch(
            build_record_sha256
        ):
            _die(f"post-lock helper receipt {helper_name} build record is invalid")
        artifact = helper_receipt.get("artifact")
        if not isinstance(artifact, dict) or set(artifact) != {
            "basename",
            "sha256",
            "size_bytes",
        }:
            _die(f"post-lock helper receipt {helper_name} artifact schema is invalid")
        basename = artifact.get("basename")
        digest = artifact.get("sha256")
        size_bytes = artifact.get("size_bytes")
        if (
            basename != _HELPER_BASENAMES[helper_name]
            or not isinstance(basename, str)
            or Path(basename).name != basename
            or basename in {".", ".."}
            or not isinstance(digest, str)
            or not SHA256_RE.fullmatch(digest)
            or isinstance(size_bytes, bool)
            or not isinstance(size_bytes, int)
            or size_bytes <= 0
        ):
            _die(f"post-lock helper receipt {helper_name} artifact identity is invalid")
        artifact_path = receipt_path.parent / basename
        snapshot = _read_file_snapshot(
            artifact_path,
            label=f"post-lock {helper_name} output",
        )
        if snapshot.sha256 != digest or snapshot.size_bytes != size_bytes:
            _die(f"post-lock {helper_name} output bytes differ from its receipt")

        native_identity = helper_receipt.get("native_identity")
        if helper_name in {"go_ssa", "csharp_ssa"}:
            try:
                observed_native = inspect_native_artifact(
                    artifact_path,
                    target=target,
                    relpath=basename,
                )
            except NativeArtifactError as exc:
                _die(str(exc))
            if native_identity != observed_native:
                _die(f"post-lock helper receipt {helper_name} native identity drifted")
        elif native_identity is not None:
            _die(f"post-lock helper receipt {helper_name} native identity must be null")

        declared_path, declared_digest = declared_inputs[helper_name]
        if helper_name != "typescript_ssa":
            if (
                declared_path is None
                or declared_path.resolve() != artifact_path.resolve()
                or declared_digest != digest
            ):
                _die(
                    f"selected {helper_name} input is not the adjacent post-lock "
                    "receipt artifact"
                )
        helper_bindings[helper_name] = {
            "input_projection": locked_helpers[helper_name],
            "build_record_sha256": build_record_sha256,
            "artifact": {
                "basename": basename,
                "sha256": digest,
                "size_bytes": size_bytes,
            },
            "native_identity": native_identity,
        }

    typescript_artifact = receipt_helpers["typescript_ssa"]["artifact"]
    plan.typescript_helper = (
        receipt_path.parent / str(typescript_artifact["basename"])
    ).resolve()
    plan.typescript_helper_sha256 = str(typescript_artifact["sha256"])
    return {
        "record": receipt["record"],
        "schema_version": receipt["schema_version"],
        "candidate_only": True,
        "counted": True,
        "target": target_name,
        "replica": replica,
        "invocation_id": invocation_id,
        "build_id": build_id,
        "filename": receipt_path.name,
        "sha256": receipt_sha256,
        "artifact_input_lock": expected_lock_reference,
        "artifact_family_id": family_id,
        "source_date_epoch": receipt["source_date_epoch"],
        "artifact_version": receipt["artifact_version"],
        "production_stamp_receipt_sha256": production_stamp_sha256,
        "toolchains": toolchains,
        "helpers": helper_bindings,
    }


def _require_canonical_artifact_input_lock(record: object) -> dict[str, Any]:
    """Require the canonical producer's artifact and schema identity."""
    if (
        not isinstance(record, dict)
        or record.get("artifact") != "ARTIFACT_INPUT_LOCK"
        or record.get("schema_version") != ARTIFACT_INPUT_LOCK_SCHEMA_VERSION
    ):
        _die("ARTIFACT_INPUT_LOCK artifact/schema identity is invalid")
    return record


def _validate_artifact_input_lock(
    plan: AssemblyPlan,
    *,
    f0_binding: dict[str, Any],
) -> dict[str, Any]:
    if plan.rehearsal:
        if (
            plan.artifact_input_lock is not None
            or plan.artifact_input_lock_file_sha256 is not None
            or plan.post_lock_helper_output_receipt is not None
        ):
            _die(
                "input-lock and post-lock helper receipts are forbidden for "
                "an explicitly ineligible rehearsal"
            )
        return {"required": False, "provided": False, "verified": False}
    if (
        plan.artifact_input_lock is None
        or plan.artifact_input_lock_file_sha256 is None
        or plan.post_lock_helper_output_receipt is None
    ):
        _die(
            "release assembly requires --artifact-input-lock and the externally "
            "frozen --artifact-input-lock-file-sha256 plus the post-lock helper "
            "output receipt"
        )
    expected_lock_file_sha256 = plan.artifact_input_lock_file_sha256
    if not SHA256_RE.fullmatch(expected_lock_file_sha256):
        _die("--artifact-input-lock-file-sha256 must be 64 lowercase hex")
    try:
        observed_lock_file_sha256 = sha256_file(plan.artifact_input_lock)
        if observed_lock_file_sha256 != expected_lock_file_sha256:
            _die(
                "ARTIFACT_INPUT_LOCK bytes differ from the externally frozen "
                "file sha256"
            )
        lock = _require_canonical_artifact_input_lock(
            verify_lock(
                REPO_ROOT,
                plan.artifact_input_lock,
                expected_file_sha256=expected_lock_file_sha256,
            )
        )
    except (ArtifactInputLockError, NativeArtifactError, OSError) as exc:
        _die(f"ARTIFACT_INPUT_LOCK verification failed: {exc}")

    if lock.get("artifact_version") != plan.version:
        _die("ARTIFACT_INPUT_LOCK artifact_version differs from wheel version")
    if lock.get("source_date_epoch") != plan.source_date_epoch:
        _die("ARTIFACT_INPUT_LOCK SOURCE_DATE_EPOCH differs from assembly")
    artifact_source_commit = lock.get("artifact_source_commit")
    if artifact_source_commit != plan.engine_sha:
        _die("ARTIFACT_INPUT_LOCK artifact source commit differs from F0 --engine-sha")
    baseline = lock.get("baseline")
    locked_engine_commit = baseline.get("locked_engine_commit") if isinstance(baseline, dict) else None
    if not isinstance(locked_engine_commit, str) or not _ENGINE_SHA_RE.fullmatch(
        locked_engine_commit
    ):
        _die("ARTIFACT_INPUT_LOCK locked engine baseline is malformed")

    post_lock_output = f0_binding.get("post_lock_production_output")
    post_lock_payload = (
        post_lock_output.get("payload")
        if isinstance(post_lock_output, dict)
        else None
    )
    post_lock_reference = (
        post_lock_payload.get("artifact_input_lock")
        if isinstance(post_lock_payload, dict)
        else None
    )
    post_lock_values = (
        post_lock_payload.get("values")
        if isinstance(post_lock_payload, dict)
        else None
    )
    expected_family_id = f"mgaf-v1:{expected_lock_file_sha256}"
    if (
        not isinstance(post_lock_output, dict)
        or post_lock_output.get("record") != "POST_LOCK_F0_PRODUCTION_OUTPUT"
        or post_lock_output.get("schema_version") != 1
        or not isinstance(post_lock_payload, dict)
        or post_lock_payload.get("target") != f"wheel-{plan.platform_tag}"
        or post_lock_payload.get("artifact_family_id") != expected_family_id
        or post_lock_payload.get("source_date_epoch") != plan.source_date_epoch
        or post_lock_payload.get("artifact_version") != plan.version
        or not isinstance(post_lock_values, dict)
        or post_lock_values.get("ENGINE_COMMIT") != plan.engine_sha
        or post_lock_values.get("ENGINE_VERSION") != plan.version
        or not isinstance(post_lock_reference, dict)
        or post_lock_reference.get("file_sha256") != expected_lock_file_sha256
        or post_lock_reference.get("payload_sha256") != lock.get("lock_sha256")
        or post_lock_reference.get("artifact_source_commit") != artifact_source_commit
    ):
        _die("post-lock F0 output does not bind this exact ARTIFACT_INPUT_LOCK")

    compile_inputs = lock.get("compile_inputs")
    if not isinstance(compile_inputs, dict):
        _die("ARTIFACT_INPUT_LOCK compile_inputs is missing")
    compile_matches = {
        "compile_policy": _require_locked_file_identity(
            compile_inputs.get("compile_policy"),
            actual_path=plan.compile_policy.path,
            expected_sha256=plan.compile_policy.sha256,
            label="compile_inputs.compile_policy",
        ),
    }
    assert plan.f0_manifest is not None
    assert plan.f0_report is not None
    pre_freeze_f0 = {
        "manifest": _locked_pre_freeze_f0_evidence(
            compile_inputs.get("f0_manifest"),
            label="compile_inputs.f0_manifest",
            selected_post_lock_path=plan.f0_manifest,
        ),
        "report": _locked_pre_freeze_f0_evidence(
            compile_inputs.get("f0_report"),
            label="compile_inputs.f0_report",
            selected_post_lock_path=plan.f0_report,
        ),
    }

    rulepack = lock.get("rulepack")
    if not isinstance(rulepack, dict) or plan.rulepack is None:
        _die("ARTIFACT_INPUT_LOCK rulepack binding is missing")
    try:
        rulepack_sha256 = sha256_file(plan.rulepack)
    except NativeArtifactError as exc:
        _die(str(exc))
    rulepack_match = _require_locked_file_identity(
        rulepack.get("pack"),
        actual_path=plan.rulepack,
        expected_sha256=rulepack_sha256,
        label="rulepack.pack",
    )

    target_name = f"wheel-{plan.platform_tag}"
    targets = lock.get("targets")
    if not isinstance(targets, list):
        _die("ARTIFACT_INPUT_LOCK targets is missing")
    matching_targets = [
        target for target in targets if isinstance(target, dict) and target.get("name") == target_name
    ]
    if len(matching_targets) != 1:
        _die(f"ARTIFACT_INPUT_LOCK does not contain exactly one {target_name} target")
    target_record = matching_targets[0]
    helpers = target_record.get("helpers")
    if not isinstance(helpers, dict) or set(helpers) != set(_HELPER_NAMES):
        _die(f"ARTIFACT_INPUT_LOCK {target_name} helper bindings are incomplete")
    if (
        plan.go_ssa_binary is None
        or plan.expect_go_ssa_sha256 is None
        or plan.cs_ssa_binary is None
        or plan.expect_cs_ssa_sha256 is None
        or plan.java_helper is None
        or plan.java_helper_sha256 is None
    ):
        _die("assembly helper inputs are incomplete")
    helper_output = _validate_post_lock_helper_output_receipt(
        plan,
        lock=lock,
        target_name=target_name,
        target_record=target_record,
        f0_binding=f0_binding,
        lock_file_sha256=expected_lock_file_sha256,
    )

    return {
        "required": True,
        "provided": True,
        "verified": True,
        "filename": plan.artifact_input_lock.name,
        "file_sha256": expected_lock_file_sha256,
        "artifact_family_id": expected_family_id,
        "lock_sha256": lock.get("lock_sha256"),
        "artifact_source_commit": artifact_source_commit,
        "locked_engine_commit": locked_engine_commit,
        "source_date_epoch": plan.source_date_epoch,
        "target": target_name,
        "compile_inputs": compile_matches,
        "pre_freeze_f0_evidence": pre_freeze_f0,
        "post_lock_f0_output": post_lock_output,
        "rulepack": rulepack_match,
        "helper_output_receipt": helper_output,
        "helpers": helper_output["helpers"],
    }


def _validate_plan_contract(plan: AssemblyPlan) -> dict[str, Any]:
    if plan.python_tag != "cp311" or plan.abi_tag != "abi3":
        _die("protected wheel tags are fixed to cp311-abi3")
    if plan.platform_tag not in SUPPORTED_PLATFORM_TARGETS:
        _die(
            f"unsupported --platform-tag {plan.platform_tag!r}; expected one of "
            f"{sorted(SUPPORTED_PLATFORM_TARGETS)}"
        )
    if not _ENGINE_SHA_RE.fullmatch(plan.engine_sha):
        _die("--engine-sha must be exactly 40 lowercase hex characters")
    for label, binary, expected in (
        ("Go", plan.go_ssa_binary, plan.expect_go_ssa_sha256),
        ("C#", plan.cs_ssa_binary, plan.expect_cs_ssa_sha256),
        ("Java", plan.java_helper, plan.java_helper_sha256),
    ):
        if (binary is None) != (expected is None):
            _die(f"{label} helper and its explicit expected sha256 must be provided together")
        if expected is not None:
            try:
                validate_expected_sha256(expected, label=f"expected {label} helper sha256")
            except NativeArtifactError as exc:
                _die(str(exc))
    if (
        isinstance(plan.source_date_epoch, bool)
        or not isinstance(plan.source_date_epoch, int)
        or plan.source_date_epoch < 0
    ):
        _die("protected assembly requires a nonnegative integer --source-date-epoch")
    if (plan.f0_manifest is None) != (plan.f0_report is None):
        _die("--f0-manifest and --f0-report must be provided together")
    if plan.f0_build_version not in _F0_BUILD_VERSIONS:
        _die("assembly requires explicit --f0-build-version {3.11,3.12,3.13}")
    if plan.expect_module_count != _RELEASE_MODULE_COUNT:
        _die(f"assembly requires --expect-module-count {_RELEASE_MODULE_COUNT}")
    if plan.no_strip:
        _die("protected assembly forbids --no-strip")
    if plan.rulepack is None:
        _die("protected assembly requires an explicit encrypted --rulepack")
    if plan.go_ssa_binary is None or plan.cs_ssa_binary is None or plan.java_helper is None:
        _die("protected assembly requires Go, C#, and Java helpers")
    f0_binding = _validate_f0_binding(plan)
    f0_binding["artifact_input_lock"] = _validate_artifact_input_lock(
        plan,
        f0_binding=f0_binding,
    )
    return f0_binding


def _validate_lib_dir(
    lib_dir: Path, interpreted_paths: tuple[str, ...]
) -> tuple[int, int]:
    pkg = lib_dir / "metricguard"
    if not pkg.is_dir():
        _die(f"--lib-dir does not contain a metricguard/ package: {lib_dir}")
    if not (pkg / "__init__.abi3.so").is_file() and not (pkg / "__init__.py").is_file():
        _die(f"metricguard/__init__.{{abi3.so,py}} missing under {pkg} — not a valid component tree")
    so_files = list(pkg.rglob("*.abi3.so"))
    py_files = [
        p for p in pkg.rglob("*.py")
        if "__pycache__" not in p.parts
    ]
    actual_py = {p.relative_to(lib_dir).as_posix() for p in py_files}
    expected_py = set(interpreted_paths)
    if actual_py != expected_py:
        missing = sorted(expected_py - actual_py)
        unexpected = sorted(actual_py - expected_py)
        _die(
            "lib-dir interpreted .py set differs from --compile-policy "
            f"(missing={missing[:10]}, unexpected={unexpected[:10]}); "
            "refusing an ambiguous THIN_PUBLIC payload"
        )
    return len(so_files), len(py_files)


# ── Deny-by-default staging allowlist ───────────────────────────────
# The protected wheel ships COMPILED artifacts plus the handful of non-.so
# files the runtime actually loads. Everything else under metricguard/ is a
# BUILD input or internal material.
#
# This is deny-by-default on purpose. The previous copy-everything staging
# shipped 113 engine source files — the whole Go SSA analyzer (83 .go), the
# Java JDT SSA (14 .java) and the Roslyn taint engine (11 .cs, including
# Sources.cs / Sinks.cs / TaintTracer.cs / Propagators.cs) — plus 65 test
# files and metricguard/memory/*.md (internal architecture, decisions log and
# business strategy). An allowlist fails toward "did not ship"; a denylist
# fails toward "shipped the crown jewels", which is what happened.
#
# `f0_counted_run.overlay_data_files` symlinks EVERY tracked non-.py file
# under metricguard/ into the lib tree, so this filter — not the lib tree — is
# what decides the wheel's payload.
_STAGE_KEEP_SUFFIXES = (".abi3.so", ".pyi")
_STAGE_KEEP_NAMES = frozenset({"py.typed"})
# Relative to the metricguard/ package root.
_STAGE_KEEP_RELPATHS = frozenset(
    {
        # TS bridge runtime config — mg-ts-taint.js require()s these at scan time.
        "scanners/deep_scan/typescript/package.json",
        "scanners/deep_scan/typescript/package-lock.json",
        "scanners/deep_scan/typescript/tsconfig.json",
    }
)
# The checked-in *.js ARE the TS bridge's release form (generated from the
# sibling *.ts, which is the build input and does not ship).
_STAGE_KEEP_GLOBS = ("scanners/deep_scan/typescript/*.js",)


def _should_stage(rel: str, interpreted_relpaths: frozenset[str]) -> bool:
    """True when a package-relative path belongs in the protected wheel."""
    name = rel.rsplit("/", 1)[-1]
    if name.endswith(_STAGE_KEEP_SUFFIXES) or name in _STAGE_KEEP_NAMES:
        return True
    if rel in _STAGE_KEEP_RELPATHS or rel in interpreted_relpaths:
        return True
    return any(fnmatch.fnmatch(rel, pat) for pat in _STAGE_KEEP_GLOBS)


def _stage_rulepack(
    plan: AssemblyPlan,
    staging: Path,
    *,
    expected_sha256: str | None,
) -> dict[str, object]:
    """R2a Step 3 — the protected wheel ships the encrypted `.mgrules` pack and
    NO plaintext rule YAML.

    Scope is deliberate (decision **P3-RP-003**, Yossi 2026-07-21): this gate
    binds to the counted F4/F7 protected artifacts, which are compiled and can
    therefore hold the at-rest obfuscation key inside a `.so`. The universal
    `py3-none-any` wheel keeps plaintext rules under the D3.3 transition
    contract — shipping it the pack would mean shipping the AES key beside it
    as a plaintext literal, which is a strictly worse posture.

    The lib tree arrives with `metricguard/rules/*.yml` symlinked in by
    `f0_counted_run.overlay_data_files`, so the raw YAML is removed here rather
    than merely "not added".
    """
    rules_dir = staging / "metricguard" / "rules"
    removed: list[str] = []
    if rules_dir.is_dir():
        for raw in sorted(rules_dir.rglob("*.yml")) + sorted(rules_dir.rglob("*.yaml")):
            raw.unlink()
            removed.append(raw.relative_to(staging).as_posix())
    if plan.rulepack is None:
        return {"pack": None, "removed_plaintext_rules": removed}

    # The builder writes an unsigned `<out>.internal_record.json` sidecar that
    # carries internal provenance (round_reference) kept out of the customer
    # manifest. Staging the pack must never sweep it in.
    if plan.rulepack.name.endswith(".internal_record.json"):
        _die(f"--rulepack points at the internal record sidecar: {plan.rulepack}")
    source = _read_file_snapshot(plan.rulepack, label="encrypted rulepack source")
    if expected_sha256 is not None and source.sha256 != expected_sha256:
        _die("encrypted rulepack source differs from ARTIFACT_INPUT_LOCK")
    rules_dir.mkdir(parents=True, exist_ok=True)
    dest = rules_dir / plan.rulepack.name
    shutil.copy2(plan.rulepack, dest)
    staged = _read_file_snapshot(dest, label="staged encrypted rulepack")
    source_after = _read_file_snapshot(plan.rulepack, label="encrypted rulepack source")
    if (
        staged.sha256 != source.sha256
        or staged.size_bytes != source.size_bytes
        or source_after.sha256 != source.sha256
        or source_after.size_bytes != source.size_bytes
    ):
        _die("encrypted rulepack changed during staging")
    return {
        "pack": dest.relative_to(staging).as_posix(),
        "pack_sha256": staged.sha256,
        "pack_size_bytes": staged.size_bytes,
        "removed_plaintext_rules": removed,
    }


def _sanitize_staged_java_helper(
    plan: AssemblyPlan,
    *,
    pkg_dst: Path,
) -> dict[str, object]:
    """Sanitize only the staged Java helper and bind source/output identity."""

    expected_sha256 = plan.java_helper_sha256
    if expected_sha256 is None:
        _die("Java SSA helper requires an explicit expected sha256")
    try:
        validate_expected_sha256(expected_sha256, label="expected Java SSA JAR sha256")
    except NativeArtifactError as exc:
        _die(str(exc))
    source_date_epoch = plan.source_date_epoch
    if (
        isinstance(source_date_epoch, bool)
        or not isinstance(source_date_epoch, int)
        or source_date_epoch < 0
    ):
        _die("Java SSA helper requires a nonnegative integer SOURCE_DATE_EPOCH")

    if plan.java_helper is None:
        _die("Java SSA helper requires an explicit --java-helper path")
    source_path = plan.java_helper
    staged_path = pkg_dst / _JAVA_HELPER_RELPATH
    try:
        source_realpath = source_path.resolve(strict=True)
    except OSError as exc:
        _die(f"cannot resolve Java SSA source JAR {source_path}: {exc}")
    if source_realpath.is_symlink() or not source_realpath.is_file():
        _die(f"Java SSA source JAR does not resolve to a regular file: {source_path}")
    if source_path.is_symlink():
        _die(f"Java SSA source JAR must be a regular non-symlink file: {source_path}")

    source_before = _read_file_snapshot(source_realpath, label="Java SSA source JAR")
    source_sha256_before = source_before.sha256
    source_size_before = source_before.size_bytes
    if source_sha256_before != expected_sha256:
        _die(
            f"Java SSA source JAR sha256 {source_sha256_before} does not match "
            f"explicit expected digest {expected_sha256}"
        )
    staged_path.parent.mkdir(parents=True, exist_ok=True)
    shutil.copy2(source_realpath, staged_path)
    staged_before = _read_file_snapshot(staged_path, label="staged Java SSA input JAR")
    staged_sha256_before = staged_before.sha256
    staged_size_before = staged_before.size_bytes
    if staged_sha256_before != expected_sha256 or staged_size_before != source_size_before:
        _die("staged Java SSA JAR is not byte-identical to its bound source")

    try:
        receipt = sanitize_java_helper(
            staged_path,
            expected_input_sha256=expected_sha256,
            source_date_epoch=source_date_epoch,
        )
    except JavaHelperSanitizationError as exc:
        _die(f"Java SSA helper sanitization failed: {exc}")
    if not isinstance(receipt, dict):
        _die("Java helper sanitizer did not return a receipt object")
    receipt_sha256 = receipt.get("receipt_sha256")
    receipt_payload = dict(receipt)
    receipt_payload.pop("receipt_sha256", None)
    calculated_receipt_sha256 = _sha256_hex(
        json.dumps(
            receipt_payload,
            ensure_ascii=False,
            separators=(",", ":"),
            sort_keys=True,
        ).encode("utf-8")
    )
    if (
        receipt.get("receipt_kind") != "JAVA_HELPER_JNA_SANITIZATION_RECEIPT"
        or receipt.get("schema_version") != 1
        or receipt.get("verdict") != "PASS"
        or receipt.get("source_date_epoch") != source_date_epoch
        or not isinstance(receipt_sha256, str)
        or not SHA256_RE.fullmatch(receipt_sha256)
        or receipt_sha256 != calculated_receipt_sha256
    ):
        _die("Java helper sanitizer returned an invalid or non-self-bound receipt")

    try:
        source_realpath_after = source_path.resolve(strict=True)
    except OSError as exc:
        _die(f"cannot resolve Java SSA helper after sanitization: {exc}")
    source_after = _read_file_snapshot(source_realpath_after, label="Java SSA source JAR")
    staged_after = _read_file_snapshot(staged_path, label="sanitized staged Java SSA JAR")
    source_sha256_after = source_after.sha256
    staged_sha256_after = staged_after.sha256
    source_size_after = source_after.size_bytes
    staged_size_after = staged_after.size_bytes
    if (
        source_realpath_after != source_realpath
        or source_path.is_symlink()
        or source_sha256_after != source_sha256_before
        or source_size_after != source_size_before
        or (source_after.device, source_after.inode) != (source_before.device, source_before.inode)
    ):
        _die("Java SSA source JAR changed during staged-only sanitization")

    try:
        independent_verification = verify_sanitized_java_output(
            staged_before.data,
            staged_after.data,
        )
    except JavaHelperSanitizationError as exc:
        _die(f"independent Java SSA output verification failed: {exc}")

    input_receipt = receipt.get("input")
    output_receipt = receipt.get("output")
    source_proof = receipt.get("source_untouched_proof")
    sanitizer_identity = receipt.get("sanitizer")
    jna_filter = receipt.get("jna_filter")
    jna_licenses = receipt.get("jna_licenses")
    member_set_proof = receipt.get("member_set_proof")
    zip_timestamp = receipt.get("zip_timestamp")
    if (
        not isinstance(input_receipt, dict)
        or input_receipt.get("expected_sha256") != expected_sha256
        or input_receipt.get("observed_sha256") != staged_sha256_before
        or input_receipt.get("size_bytes") != staged_size_before
        or Path(str(input_receipt.get("path", ""))).absolute() != staged_path.absolute()
        or not isinstance(output_receipt, dict)
        or output_receipt.get("sha256") != staged_sha256_after
        or output_receipt.get("size_bytes") != staged_size_after
        or output_receipt.get("compression") != "ZIP_STORED"
        or Path(str(output_receipt.get("path", ""))).absolute() != staged_path.absolute()
        or not isinstance(source_proof, dict)
        or source_proof.get("expected_sha256") != expected_sha256
        or source_proof.get("before_sha256") != expected_sha256
        or source_proof.get("after_sha256") != expected_sha256
        or source_proof.get("unchanged") is not True
        or source_proof.get("distinct_from_staged_input") is not True
        or not isinstance(zip_timestamp, dict)
        or isinstance(zip_timestamp.get("effective_epoch"), bool)
        or not isinstance(zip_timestamp.get("effective_epoch"), int)
        or zip_timestamp.get("effective_epoch") != source_date_epoch - source_date_epoch % 2
    ):
        _die("Java helper sanitizer receipt does not bind its exact input/output/source/SDE")

    if not isinstance(sanitizer_identity, dict):
        _die("Java helper sanitizer receipt lacks sanitizer source identity")
    sanitizer_path_value = sanitizer_identity.get("path")
    sanitizer_sha256 = sanitizer_identity.get("sha256")
    try:
        sanitizer_path = Path(str(sanitizer_path_value)).resolve(strict=True)
        actual_sanitizer_sha256 = sha256_file(sanitizer_path)
    except (OSError, NativeArtifactError) as exc:
        _die(f"cannot verify Java helper sanitizer source identity: {exc}")
    executed_sanitizer_path = Path(sanitize_java_helper.__code__.co_filename).resolve()
    if (
        sanitizer_path != executed_sanitizer_path
        or sanitizer_identity.get("version") != 1
        or not isinstance(sanitizer_sha256, str)
        or sanitizer_sha256 != actual_sanitizer_sha256
    ):
        _die("Java helper sanitizer receipt source identity differs from executed code")

    if not isinstance(jna_filter, dict):
        _die("Java helper sanitizer receipt lacks the JNA filter proof")
    retained = jna_filter.get("retained")
    removed = jna_filter.get("removed")
    if (
        jna_filter.get("expected_input_native_count") != 28
        or jna_filter.get("input_native_set_exact") is not True
        or jna_filter.get("retained_count") != 4
        or jna_filter.get("removed_count") != 24
        or not isinstance(retained, list)
        or len(retained) != 4
        or not isinstance(removed, list)
        or len(removed) != 24
    ):
        _die("Java helper sanitizer receipt has an incomplete JNA inventory proof")
    retained_manifest_sha256 = _sha256_hex(
        json.dumps(
            retained,
            ensure_ascii=False,
            separators=(",", ":"),
            sort_keys=True,
        ).encode("utf-8")
    )
    removed_manifest_sha256 = _sha256_hex(
        json.dumps(
            removed,
            ensure_ascii=False,
            separators=(",", ":"),
            sort_keys=True,
        ).encode("utf-8")
    )
    if (
        jna_filter.get("retained_manifest_sha256") != retained_manifest_sha256
        or jna_filter.get("removed_manifest_sha256") != removed_manifest_sha256
    ):
        _die("Java helper sanitizer JNA manifest digests do not match their records")
    retained_by_path = {
        item.get("path"): item for item in retained if isinstance(item, dict)
    }
    if set(retained_by_path) != _JAVA_RETAINED_NATIVE_PATHS:
        _die("Java helper sanitizer receipt retained the wrong JNA native set")
    for path, item in retained_by_path.items():
        digest = item.get("sha256")
        binary = item.get("binary")
        expected_format = "Mach-O" if path.startswith("com/sun/jna/darwin-") else "ELF"
        expected_arch = "arm64" if "aarch64" in path else "x86_64"
        if (
            not isinstance(digest, str)
            or not SHA256_RE.fullmatch(digest)
            or not isinstance(binary, dict)
            or binary.get("format") != expected_format
            or binary.get("architecture") != expected_arch
            or binary.get("bits") != 64
        ):
            _die(f"Java helper sanitizer retained-native identity is invalid for {path}")
    removed_paths = {
        item.get("path") for item in removed if isinstance(item, dict)
    }
    if (
        len(removed_paths) != 24
        or removed_paths & _JAVA_RETAINED_NATIVE_PATHS
        or any(
            not isinstance(item, dict)
            or not isinstance(item.get("sha256"), str)
            or not SHA256_RE.fullmatch(item["sha256"])
            for item in removed
        )
    ):
        _die("Java helper sanitizer removed-native inventory is invalid")
    if (
        not isinstance(member_set_proof, dict)
        or member_set_proof.get("expected_output_equals_actual") is not True
        or not isinstance(member_set_proof.get("non_native"), dict)
        or member_set_proof["non_native"].get("byte_identical") is not True
    ):
        _die("Java helper sanitizer receipt lacks exact member preservation proof")
    if (
        retained != independent_verification["retained"]
        or removed != independent_verification["removed"]
        or member_set_proof != independent_verification["member_set_proof"]
        or not isinstance(jna_licenses, dict)
        or jna_licenses.get("preserved") is not True
        or jna_licenses.get("members") != independent_verification["licenses"]
    ):
        _die("Java helper sanitizer receipt differs from independent JAR byte verification")

    return {
        "source_path": str(source_path),
        "source_realpath": str(source_realpath),
        "source_was_symlink": False,
        "expected_source_sha256": expected_sha256,
        "source_sha256_before": source_sha256_before,
        "source_sha256_after": source_sha256_after,
        "source_size_bytes_before": source_size_before,
        "source_size_bytes_after": source_size_after,
        "source_immutable_after_transform": True,
        "staged_path": f"metricguard/{_JAVA_HELPER_RELPATH}",
        "staged_sha256_before_transform": staged_sha256_before,
        "staged_sha256_after_transform": staged_sha256_after,
        "staged_size_bytes_before_transform": staged_size_before,
        "staged_size_bytes_after_transform": staged_size_after,
        "source_date_epoch": source_date_epoch,
        "sanitizer_receipt_sha256": receipt_sha256,
        "sanitizer_receipt": receipt,
        "independent_output_verification": independent_verification,
    }


def stage_tree(
    plan: AssemblyPlan,
    staging: Path,
    *,
    expected_compiled_artifacts: dict[str, dict[str, Any]] | None = None,
    expected_rulepack_sha256: str | None = None,
) -> dict[str, object]:
    pkg_src = plan.lib_dir / "metricguard"
    pkg_dst = staging / "metricguard"
    # Deny-by-default: copy ONLY what `_should_stage` admits. This also covers
    # what the old ignore-list handled — __pycache__/*.pyc (interpreter-local
    # build residue), .DS_Store (Finder litter), and node_modules (the ~80 MB TS
    # runtime the D3.3 contract excludes from every wheel shape) — none of which
    # can match the allowlist.
    excluded: list[str] = []
    interpreted_relpaths = plan.compile_policy.package_relative_paths
    for src in sorted(pkg_src.rglob("*")):
        if src.is_dir() or src.is_symlink() and not src.exists():
            continue
        rel = src.relative_to(pkg_src).as_posix()
        if "__pycache__" in rel.split("/") or "node_modules" in rel.split("/"):
            continue
        if not _should_stage(rel, interpreted_relpaths):
            excluded.append(rel)
            continue
        dest = pkg_dst / rel
        dest.parent.mkdir(parents=True, exist_ok=True)
        shutil.copy2(src, dest)   # follows the overlay's symlinks by design
    pkg_dst.mkdir(parents=True, exist_ok=True)

    if expected_compiled_artifacts is None:
        if not plan.rehearsal:
            _die("release staging requires exact counted compiled-artifact identities")
    else:
        staged_compiled = {
            path.relative_to(staging).as_posix(): path
            for path in pkg_dst.rglob("*.abi3.so")
            if path.is_file()
        }
        if set(staged_compiled) != set(expected_compiled_artifacts):
            _die("staged compiled artifact set differs from counted F0 identities")
        for relpath, path in sorted(staged_compiled.items()):
            expected = expected_compiled_artifacts[relpath]
            observed = _read_file_snapshot(path, label=f"staged counted artifact {relpath}")
            if (
                observed.sha256 != expected.get("sha256")
                or observed.size_bytes != expected.get("size_bytes")
            ):
                _die(f"staged compiled artifact differs from counted F0 bytes: {relpath}")

    def _stage_binary(
        src: Path,
        rel_dest: str,
        *,
        expected_sha256: str | None,
        label: str,
        executable: bool = True,
    ) -> tuple[Path, dict[str, object]]:
        if expected_sha256 is None:
            _die(f"{label} requires an explicit expected sha256")
        try:
            validate_expected_sha256(expected_sha256, label=f"expected {label} sha256")
            source_sha = sha256_file(src)
        except NativeArtifactError as exc:
            _die(str(exc))
        if source_sha != expected_sha256:
            _die(
                f"{label} sha256 {source_sha} does not match explicit expected "
                f"digest {expected_sha256}"
            )
        source_size = src.stat().st_size
        dest = pkg_dst / rel_dest
        dest.parent.mkdir(parents=True, exist_ok=True)
        shutil.copy2(src, dest)
        if executable:
            mode = dest.stat().st_mode
            dest.chmod(mode | stat.S_IEXEC | stat.S_IXGRP | stat.S_IXOTH)
        try:
            source_sha_after = sha256_file(src)
            staged_sha = sha256_file(dest)
        except NativeArtifactError as exc:
            _die(str(exc))
        if source_sha_after != source_sha or src.stat().st_size != source_size:
            _die(f"{label} source changed during staged-only assembly")
        if staged_sha != source_sha or dest.stat().st_size != source_size:
            _die(f"{label} staging copy is not byte-identical to its bound source")
        return dest, {
            "source_path": str(src),
            "expected_sha256": expected_sha256,
            "source_sha256": source_sha,
            "source_size_bytes": source_size,
            "staged_path": f"metricguard/{rel_dest}",
            "staged_sha256_before_transform": staged_sha,
            "staged_size_bytes_before_transform": dest.stat().st_size,
            "source_immutable_after_copy": True,
        }

    native_helpers: dict[str, dict[str, object]] = {}
    if plan.go_ssa_binary is not None:
        _go_dest, native_helpers["go_ssa"] = _stage_binary(
            plan.go_ssa_binary,
            "scanners/deep_scan/go/analyzer/mg-go-ssa",
            expected_sha256=plan.expect_go_ssa_sha256,
            label="Go SSA helper",
        )
    native_path_record: dict[str, object] | None = None
    if plan.cs_ssa_binary is not None:
        if plan.expect_cs_runtime_build_paths is None:
            _die(
                "a C# SSA binary requires an explicit "
                "--expect-cs-runtime-build-paths value (0 is allowed)"
            )
        cs_dest, native_helpers["cs_ssa"] = _stage_binary(
            plan.cs_ssa_binary,
            "scanners/deep_scan/csharp/mg-cs-ssa",
            expected_sha256=plan.expect_cs_ssa_sha256,
            label="C# SSA helper",
        )
        try:
            native_path_record = sanitize_native_build_paths(
                cs_dest,
                expected_count=plan.expect_cs_runtime_build_paths,
            )
        except SanitizationError as exc:
            _die(f"C# SSA native build-path sanitization failed: {exc}")
        try:
            source_sha_after = sha256_file(plan.cs_ssa_binary)
            staged_sha_after = sha256_file(cs_dest)
        except NativeArtifactError as exc:
            _die(str(exc))
        cs_record = native_helpers["cs_ssa"]
        if source_sha_after != cs_record["source_sha256"]:
            _die("C# SSA source changed during staged-only sanitization")
        cs_record["source_immutable_after_transform"] = True
        cs_record["staged_sha256_after_transform"] = staged_sha_after
        cs_record["staged_size_bytes_after_transform"] = cs_dest.stat().st_size
    elif plan.expect_cs_runtime_build_paths is not None:
        _die(
            "--expect-cs-runtime-build-paths is only valid with --cs-ssa-binary"
        )

    if plan.typescript_helper is not None:
        _ts_dest, native_helpers["typescript_ssa"] = _stage_binary(
            plan.typescript_helper,
            "scanners/deep_scan/typescript/mg-ts-taint.js",
            expected_sha256=plan.typescript_helper_sha256,
            label="TypeScript SSA helper",
            executable=False,
        )
    elif not plan.rehearsal:
        _die("release staging requires the receipt-bound TypeScript SSA helper")

    java_helper_record = _sanitize_staged_java_helper(
        plan,
        pkg_dst=pkg_dst,
    )
    strip_record = _strip_debug_symbols(plan, pkg_dst)
    if not plan.rehearsal and expected_rulepack_sha256 is None:
        _die("release staging requires the locked encrypted rulepack digest")
    rulepack_record = _stage_rulepack(
        plan,
        staging,
        expected_sha256=expected_rulepack_sha256,
    )
    return {
        **rulepack_record,
        "strip": strip_record,
        "native_helpers": native_helpers,
        "native_build_path_sanitizer": native_path_record,
        "java_helper_sanitizer": java_helper_record,
        "excluded_count": len(excluded),
        "excluded_sample": excluded[:20],
    }


def _strip_debug_symbols(plan: AssemblyPlan, pkg_dst: Path) -> dict[str, object]:
    """Remove debug symbols from the staged compiled modules.

    Cython does NOT write the build path into its generated C (verified: zero
    matches in the `.c`). The leak comes from the compiler's debug map — on
    macOS, ``N_OSO`` stabs entries recording each object file's ABSOLUTE path —
    so every shipped `.so` otherwise names the build host's home directory and
    worktree layout (``/Users/<user>/f0-counted/wt-…/v3.12/c/…``), readable with
    plain ``strings``.

    ``strip -S -x`` (strip debug info + discard local symbols) removes them
    without recompiling. The exported ``PyInit_*`` symbols every extension needs
    are global and survive. Verified on the real 146-module darwin-arm64 lib:
    build-path matches 155 → 0, all 146 modules still import (identical to the
    unstripped control), the embedded pins still self-check, ~18% smaller.

    Only the engine's own compiled extensions are stripped. The Go and .NET
    helper binaries are left alone: their toolchains manage their own symbol
    requirements and a generic strip is a known way to break them.
    """
    if plan.no_strip:
        return {"stripped": False, "reason": "--no-strip requested"}
    tool_candidate = shutil.which("strip")
    if tool_candidate is None:
        # Fail closed: silently shipping unstripped modules would leak the
        # build host, and the whole point is that this is not optional.
        _die("`strip` not found on PATH — refusing to assemble a wheel whose "
             "compiled modules would carry build-host debug paths "
             "(pass --no-strip to override deliberately)")
    try:
        tool_path = Path(tool_candidate).resolve(strict=True)
        if tool_path.is_symlink() or not tool_path.is_file():
            _die(f"resolved strip tool is not a regular file: {tool_path}")
        tool_sha256 = sha256_file(tool_path)
    except (OSError, NativeArtifactError) as exc:
        _die(f"cannot bind strip tool identity: {exc}")
    tool = str(tool_path)
    version_proc = subprocess.run(
        [tool, "--version"],
        capture_output=True,
        text=True,
        check=False,
    )
    version_output = "\n".join(
        part.strip()
        for part in (
            getattr(version_proc, "stdout", ""),
            getattr(version_proc, "stderr", ""),
        )
        if part and part.strip()
    )[:4000]
    if not version_output:
        _die("strip --version produced no identity output")

    targets = sorted(pkg_dst.rglob("*.abi3.so"))
    if not targets:
        return {"stripped": False, "reason": "no .abi3.so in the staged tree"}
    before = sum(p.stat().st_size for p in targets)
    target_relpaths = [
        f"metricguard/{path.relative_to(pkg_dst).as_posix()}" for path in targets
    ]
    proc = subprocess.run(
        [tool, *_STRIP_FLAGS, *[str(p) for p in targets]],
        capture_output=True, text=True, check=False,
    )
    if proc.returncode != 0:
        _die(f"strip failed rc={proc.returncode}: {proc.stderr.strip()[:2000]}")
    after = sum(p.stat().st_size for p in targets)
    return {
        "stripped": True,
        "tool": tool,
        "tool_realpath": tool,
        "tool_sha256": tool_sha256,
        "version_argv": [tool, "--version"],
        "version_returncode": version_proc.returncode,
        "version_output": version_output,
        "flags": list(_STRIP_FLAGS),
        "argv_template": [
            tool,
            *_STRIP_FLAGS,
            "<staging>/metricguard/**/*.abi3.so (expanded in sorted order)",
        ],
        "target_relpaths": target_relpaths,
        "modules": len(targets),
        "bytes_before": before,
        "bytes_after": after,
        "bytes_saved": before - after,
    }


def _validate_staged_native_artifacts(
    plan: AssemblyPlan, staging: Path
) -> dict[str, object]:
    """Prove every native payload file matches the wheel's actual target."""

    target = SUPPORTED_PLATFORM_TARGETS[plan.platform_tag]
    pkg = staging / "metricguard"
    extension_paths = sorted(pkg.rglob("*.abi3.so"))
    expected_extension_count = plan.expect_module_count - len(plan.compile_policy.module_paths)
    if len(extension_paths) != expected_extension_count:
        _die(
            f"staged native extension count {len(extension_paths)} != expected "
            f"{expected_extension_count}"
        )
    native_paths: list[Path] = list(extension_paths)
    helper_relpaths: dict[str, str] = {}
    if plan.go_ssa_binary is not None:
        helper_relpaths["go_ssa"] = "metricguard/scanners/deep_scan/go/analyzer/mg-go-ssa"
    if plan.cs_ssa_binary is not None:
        helper_relpaths["cs_ssa"] = "metricguard/scanners/deep_scan/csharp/mg-cs-ssa"
    native_paths.extend(staging / relpath for relpath in helper_relpaths.values())

    records: list[dict[str, Any]] = []
    for path in sorted(native_paths):
        expected_init: str | None = None
        if path in extension_paths:
            stem = path.name.removesuffix(".abi3.so")
            if stem == "__init__":
                stem = path.parent.name
            expected_init = f"PyInit_{stem}"
            marker = expected_init.encode("ascii")
            overlap = b""
            found = False
            try:
                with path.open("rb") as handle:
                    for chunk in iter(lambda: handle.read(1024 * 1024), b""):
                        window = overlap + chunk
                        if marker in window:
                            found = True
                            break
                        overlap = window[-max(0, len(marker) - 1) :]
            except OSError as exc:
                _die(f"cannot inspect Python initializer identity in {path}: {exc}")
            if not found:
                _die(
                    f"native extension at {path.relative_to(staging)} does not contain "
                    f"its path-bound initializer {expected_init}"
                )
        try:
            record = inspect_native_artifact(
                path,
                target=target,
                relpath=path.relative_to(staging).as_posix(),
            )
        except NativeArtifactError as exc:
            _die(f"native target validation failed: {exc}")
        if path in extension_paths:
            record["role"] = "python-extension"
            record["expected_python_initializer"] = expected_init
            record["python_initializer_present"] = True
        else:
            record["role"] = next(
                role for role, relpath in helper_relpaths.items() if staging / relpath == path
            )
        records.append(record)
    return {
        "target": {
            "platform_tag": plan.platform_tag,
            "format": target.binary_format,
            "machine": target.machine,
        },
        "extension_count": len(extension_paths),
        "helper_count": len(helper_relpaths),
        "artifacts": records,
    }


def _component_tree_identity(staging: Path) -> dict[str, object]:
    """Return a deterministic digest and per-file identities for payload input."""

    package = staging / "metricguard"
    entries: list[dict[str, object]] = []
    for path in sorted(package.rglob("*")):
        if path.is_symlink():
            _die(f"staged component tree contains a symlink: {path}")
        if not path.is_file():
            continue
        relpath = path.relative_to(staging).as_posix()
        snapshot = _read_file_snapshot(path, label=f"staged component {relpath}")
        entries.append(
            {
                "path": relpath,
                "sha256": snapshot.sha256,
                "size_bytes": snapshot.size_bytes,
            }
        )
    canonical = json.dumps(entries, sort_keys=True, separators=(",", ":")).encode("utf-8")
    return {
        "algorithm": "sha256(canonical-json(sorted(path,sha256,size_bytes)))",
        "tree_sha256": _sha256_hex(canonical),
        "file_count": len(entries),
        "files": entries,
    }


def write_dist_info(plan: AssemblyPlan, staging: Path, meta: dict) -> Path:
    # PEP 427 escaping (runs of -_. -> _) applies to the distribution NAME
    # component only; the VERSION is used in its PEP 440 canonical form
    # (dots preserved — "1.9.1", not "1_9_1", or `packaging.utils.
    # parse_wheel_filename` / abi3audit reject it as an invalid version).
    dist_info_name = f"{_wheel_component(plan.name)}-{plan.version}.dist-info"
    dist_info = staging / dist_info_name
    dist_info.mkdir(parents=True)

    (dist_info / "METADATA").write_text(_metadata_text(meta), encoding="utf-8")
    assembly_kind = "rehearsal" if plan.rehearsal else "release"
    (dist_info / "WHEEL").write_text(
        "Wheel-Version: 1.0\n"
        f"Generator: metricguard-wheel-assemble (F4 {assembly_kind})\n"
        "Root-Is-Purelib: false\n"
        f"Tag: {plan.python_tag}-{plan.abi_tag}-{plan.platform_tag}\n",
        encoding="utf-8",
    )
    scripts = meta.get("scripts", {})
    ep_lines = ["[console_scripts]"]
    for k, v in scripts.items():
        ep_lines.append(f"{k} = {v}")
    (dist_info / "entry_points.txt").write_text("\n".join(ep_lines) + "\n", encoding="utf-8")
    (dist_info / "top_level.txt").write_text("metricguard\n", encoding="utf-8")
    return dist_info


def write_record(staging: Path, dist_info: Path) -> None:
    record_path = dist_info / "RECORD"
    rows: list[tuple[str, str, str]] = []
    all_files = sorted(
        p for p in staging.rglob("*") if p.is_file() and p != record_path
    )
    for p in all_files:
        rel = p.relative_to(staging).as_posix()
        data = p.read_bytes()
        rows.append((rel, _record_hash(data), str(len(data))))
    rows.append((record_path.relative_to(staging).as_posix(), "", ""))
    with open(record_path, "w", newline="", encoding="utf-8") as fh:
        writer = csv.writer(fh, lineterminator="\n")
        writer.writerows(rows)


def build_wheel_zip(plan: AssemblyPlan, staging: Path) -> Path:
    wheel_name = (
        "-".join(
            [
                _wheel_component(plan.name),
                plan.version,  # PEP 440 canonical form — dots preserved
                plan.python_tag,
                plan.abi_tag,
                plan.platform_tag,
            ]
        )
        + ".whl"
    )
    plan.out_dir.mkdir(parents=True, exist_ok=True)
    out_path = plan.out_dir / wheel_name
    files = sorted(p for p in staging.rglob("*") if p.is_file())
    with zipfile.ZipFile(out_path, "w", compression=zipfile.ZIP_DEFLATED) as zf:
        for p in files:
            arcname = p.relative_to(staging).as_posix()
            zi = zipfile.ZipInfo(arcname, date_time=(1980, 1, 1, 0, 0, 0))
            zi.external_attr = (p.stat().st_mode & 0xFFFF) << 16
            zi.compress_type = zipfile.ZIP_DEFLATED
            zf.writestr(zi, p.read_bytes())
    return out_path


def _verify_built_wheel(
    wheel_path: Path,
    *,
    component_tree: dict[str, object],
    staging_record: dict[str, object],
) -> tuple[_FileSnapshot, dict[str, object]]:
    """Bind final ZIP bytes to RECORD, component-tree, and locked rulepack bytes."""

    wheel = _read_file_snapshot(wheel_path, label="assembled wheel")
    try:
        with zipfile.ZipFile(io.BytesIO(wheel.data)) as archive:
            infos = archive.infolist()
            names = [info.filename for info in infos]
            if len(names) != len(set(names)):
                _die("assembled wheel contains duplicate ZIP member names")
            payloads: dict[str, bytes] = {}
            for info in infos:
                pure = PurePosixPath(info.filename)
                if (
                    pure.is_absolute()
                    or "\\" in info.filename
                    or any(part in {"", ".", ".."} for part in pure.parts)
                    or info.is_dir()
                    or info.flag_bits & 0x1
                ):
                    _die(f"assembled wheel contains an unsafe ZIP member: {info.filename!r}")
                mode = info.external_attr >> 16
                if stat.S_ISLNK(mode) or (stat.S_IFMT(mode) not in {0, stat.S_IFREG}):
                    _die(f"assembled wheel contains a symlink/special member: {info.filename}")
                payload = archive.read(info)
                if len(payload) != info.file_size:
                    _die(f"assembled wheel member size changed while reading: {info.filename}")
                payloads[info.filename] = payload
    except (OSError, zipfile.BadZipFile, RuntimeError, UnicodeDecodeError) as exc:
        _die(f"assembled wheel is not a safely readable ZIP: {exc}")

    record_names = [name for name in payloads if name.endswith(".dist-info/RECORD")]
    if len(record_names) != 1:
        _die("assembled wheel must contain exactly one dist-info/RECORD")
    record_name = record_names[0]
    try:
        parsed_rows = list(csv.reader(io.StringIO(payloads[record_name].decode("utf-8"))))
    except (UnicodeDecodeError, csv.Error) as exc:
        _die(f"assembled wheel RECORD is malformed: {exc}")
    rows: dict[str, tuple[str, str]] = {}
    for index, row in enumerate(parsed_rows):
        if len(row) != 3 or row[0] in rows:
            _die(f"assembled wheel RECORD row {index} is malformed or duplicate")
        rows[row[0]] = (row[1], row[2])
    if set(rows) != set(payloads):
        _die("assembled wheel RECORD path set differs from ZIP payload")
    for name, payload in payloads.items():
        digest, size = rows[name]
        if name == record_name:
            if digest or size:
                _die("assembled wheel RECORD must leave its own digest and size empty")
        elif digest != _record_hash(payload) or size != str(len(payload)):
            _die(f"assembled wheel RECORD identity mismatch for {name}")

    raw_components = component_tree.get("files")
    if not isinstance(raw_components, list):
        _die("component-tree receipt lacks its file identities")
    components: dict[str, dict[str, object]] = {}
    for item in raw_components:
        if not isinstance(item, dict) or not isinstance(item.get("path"), str):
            _die("component-tree receipt contains a malformed file identity")
        path = item["path"]
        if path in components:
            _die(f"component-tree receipt repeats {path}")
        components[path] = item
    wheel_components = {name for name in payloads if name.startswith("metricguard/")}
    if set(components) != wheel_components:
        _die("assembled wheel package path set differs from staged component tree")
    for name, item in components.items():
        payload = payloads[name]
        if item.get("sha256") != _sha256_hex(payload) or item.get("size_bytes") != len(payload):
            _die(f"assembled wheel component differs from staged identity: {name}")

    pack_path = staging_record.get("pack")
    pack_sha256 = staging_record.get("pack_sha256")
    pack_size = staging_record.get("pack_size_bytes")
    if (
        not isinstance(pack_path, str)
        or pack_path not in payloads
        or pack_sha256 != _sha256_hex(payloads[pack_path])
        or pack_size != len(payloads[pack_path])
    ):
        _die("assembled wheel encrypted rulepack differs from its locked staged identity")
    return wheel, {
        "verified": True,
        "member_count": len(payloads),
        "record_path": record_name,
        "record_sha256": _sha256_hex(payloads[record_name]),
        "component_tree_sha256": component_tree.get("tree_sha256"),
        "rulepack_path": pack_path,
        "rulepack_sha256": pack_sha256,
    }


def main() -> int:
    p = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    p.add_argument("--lib-dir", type=Path, required=True, help="f0_counted_run.py v<ver>/lib output tree")
    p.add_argument("--go-ssa-binary", type=Path, default=None)
    p.add_argument("--cs-ssa-binary", type=Path, default=None)
    p.add_argument(
        "--expect-go-ssa-sha256",
        default=None,
        help="required exact lowercase sha256 of --go-ssa-binary",
    )
    p.add_argument(
        "--expect-cs-ssa-sha256",
        default=None,
        help="required exact lowercase sha256 of --cs-ssa-binary before staged sanitization",
    )
    p.add_argument(
        "--expect-cs-runtime-build-paths",
        type=int,
        default=None,
        help="exact reviewed .NET runtime source-path count; required with "
        "--cs-ssa-binary (explicit 0 is allowed)",
    )
    p.add_argument(
        "--java-helper",
        type=Path,
        required=True,
        help="exact caller-selected mg-java-ssa.jar input to sanitize in staging",
    )
    p.add_argument(
        "--java-helper-sha256",
        required=True,
        help="required exact lowercase sha256 of --java-helper before staged sanitization",
    )
    p.add_argument(
        "--source-date-epoch",
        type=int,
        required=True,
        help="input-lock Unix epoch used for deterministic staged JAR normalization",
    )
    p.add_argument("--python-tag", default="cp311")
    p.add_argument("--abi-tag", default="abi3")
    p.add_argument(
        "--platform-tag",
        required=True,
        help="strict protected-wheel target (e.g. macosx_14_0_arm64 or "
        "manylinux_2_28_x86_64)",
    )
    p.add_argument("--engine-sha", required=True, help="pinned engine commit the lib-dir was compiled from")
    p.add_argument(
        "--f0-manifest",
        type=Path,
        default=None,
        help="strict FULL_SURFACE_MANIFEST.json from the release F0 run",
    )
    p.add_argument(
        "--f0-report",
        type=Path,
        default=None,
        help="F0_COUNTED_REPORT.json paired with --f0-manifest (exact GO required "
        "unless --rehearsal)",
    )
    p.add_argument(
        "--f0-build-version",
        choices=sorted(_F0_BUILD_VERSIONS),
        default=None,
        help="exact F0 abi3 lib/report build version selected for --lib-dir",
    )
    p.add_argument(
        "--artifact-input-lock",
        type=Path,
        default=None,
        help="verified final ARTIFACT_INPUT_LOCK; mandatory for release and forbidden "
        "for --rehearsal",
    )
    p.add_argument(
        "--artifact-input-lock-file-sha256",
        default=None,
        help="externally frozen sha256 of the exact canonical input-lock file; "
        "mandatory for release and forbidden for --rehearsal",
    )
    p.add_argument(
        "--f0-post-lock-receipt",
        type=Path,
        default=None,
        help="standalone atomic POST_LOCK_F0_PRODUCTION_OUTPUT receipt; mandatory "
        "for release and forbidden for --rehearsal",
    )
    p.add_argument(
        "--post-lock-helper-output-receipt",
        type=Path,
        default=None,
        help="single atomic counted receipt for the target's fresh Go, C#, Java, "
        "and TypeScript helper outputs",
    )
    p.add_argument(
        "--compile-policy",
        type=Path,
        default=REPO_ROOT / "factory" / "compile_policy.json",
        help="strict interpreted-module policy (default: factory/compile_policy.json); "
        "its resolved path and digest are recorded in assembly evidence",
    )
    p.add_argument("--no-strip", action="store_true",
                   help="do NOT strip debug symbols from the staged .abi3.so "
                        "modules. They embed the build host's absolute paths, so "
                        "this is for debugging builds only — never a release")
    p.add_argument("--rulepack", type=Path, default=None,
                   help="encrypted .mgrules pack to ship in place of plaintext "
                        "rules/*.yml (R2a Step 3 / P3-RP-003). Raw rule YAML is "
                        "stripped from the staged tree either way; omit only for "
                        "an explicitly non-RC rehearsal wheel")
    p.add_argument("--out-dir", type=Path, default=REPO_ROOT / "dist" / "f4")
    p.add_argument("--expect-module-count", type=int, default=150)
    p.add_argument("--evidence-json", type=Path, default=None, help="path to write the assembly evidence record")
    p.add_argument(
        "--rehearsal",
        action="store_true",
        help="permit only a successful historical PARTIAL/single-version F0 proof; "
        "all surface/native/digest gates remain enforced and output is ineligible",
    )
    args = p.parse_args()

    if args.expect_cs_runtime_build_paths is not None and args.expect_cs_runtime_build_paths < 0:
        _die("--expect-cs-runtime-build-paths must be nonnegative")
    if args.cs_ssa_binary is not None and args.expect_cs_runtime_build_paths is None:
        _die(
            "--cs-ssa-binary requires explicit --expect-cs-runtime-build-paths "
            "(use 0 only when the reviewed artifact contains none)"
        )
    if args.cs_ssa_binary is None and args.expect_cs_runtime_build_paths is not None:
        _die("--expect-cs-runtime-build-paths requires --cs-ssa-binary")
    if not args.rehearsal and args.evidence_json is None:
        _die("release assembly requires --evidence-json for its fail-closed receipt")

    lib_dir = args.lib_dir.resolve()
    try:
        compile_policy = load_compile_policy(args.compile_policy)
    except CompilePolicyError as exc:
        _die(str(exc))
    so_count, py_count = _validate_lib_dir(lib_dir, compile_policy.module_paths)
    total = so_count + py_count
    if total != args.expect_module_count:
        _die(
            f"lib-dir module count {total} (so={so_count} py={py_count}) != "
            f"--expect-module-count {args.expect_module_count}"
        )

    for label, path in (
        ("--go-ssa-binary", args.go_ssa_binary),
        ("--cs-ssa-binary", args.cs_ssa_binary),
        ("--java-helper", args.java_helper),
        ("--f0-post-lock-receipt", args.f0_post_lock_receipt),
        (
            "--post-lock-helper-output-receipt",
            args.post_lock_helper_output_receipt,
        ),
    ):
        if path is not None and not path.resolve().is_file():
            _die(f"{label} does not exist: {path}")

    meta = _load_project_metadata()
    plan = AssemblyPlan(
        lib_dir=lib_dir,
        out_dir=args.out_dir.resolve(),
        python_tag=args.python_tag,
        abi_tag=args.abi_tag,
        platform_tag=args.platform_tag,
        go_ssa_binary=args.go_ssa_binary.resolve() if args.go_ssa_binary else None,
        cs_ssa_binary=args.cs_ssa_binary.resolve() if args.cs_ssa_binary else None,
        engine_sha=args.engine_sha,
        name=meta["name"],
        version=meta["version"],
        expect_module_count=args.expect_module_count,
        compile_policy=compile_policy,
        expect_go_ssa_sha256=args.expect_go_ssa_sha256,
        expect_cs_ssa_sha256=args.expect_cs_ssa_sha256,
        java_helper=args.java_helper.resolve(),
        java_helper_sha256=args.java_helper_sha256,
        expect_cs_runtime_build_paths=args.expect_cs_runtime_build_paths,
        source_date_epoch=args.source_date_epoch,
        rulepack=args.rulepack.resolve() if args.rulepack else None,
        no_strip=bool(args.no_strip),
        rehearsal=bool(args.rehearsal),
        f0_manifest=args.f0_manifest.resolve() if args.f0_manifest else None,
        f0_report=args.f0_report.resolve() if args.f0_report else None,
        f0_build_version=args.f0_build_version,
        artifact_input_lock=(
            args.artifact_input_lock.resolve() if args.artifact_input_lock else None
        ),
        artifact_input_lock_file_sha256=args.artifact_input_lock_file_sha256,
        f0_post_lock_receipt=(
            args.f0_post_lock_receipt.resolve() if args.f0_post_lock_receipt else None
        ),
        post_lock_helper_output_receipt=(
            args.post_lock_helper_output_receipt.resolve()
            if args.post_lock_helper_output_receipt
            else None
        ),
    )
    if plan.rulepack is not None and not plan.rulepack.is_file():
        _die(f"--rulepack does not exist: {plan.rulepack}")
    f0_binding = _validate_plan_contract(plan)

    with tempfile.TemporaryDirectory(prefix="mg-wheel-assemble-") as tmp:
        staging = Path(tmp) / "staging"
        staging.mkdir()
        lock_binding = f0_binding["artifact_input_lock"]
        locked_rulepack = lock_binding.get("rulepack")
        expected_rulepack_sha256 = (
            locked_rulepack.get("sha256") if isinstance(locked_rulepack, dict) else None
        )
        staging_record = stage_tree(
            plan,
            staging,
            expected_compiled_artifacts=f0_binding["compiled_artifacts"],
            expected_rulepack_sha256=expected_rulepack_sha256,
        )
        native_record = _validate_staged_native_artifacts(plan, staging)
        component_tree = _component_tree_identity(staging)
        dist_info = write_dist_info(plan, staging, meta)
        write_record(staging, dist_info)
        wheel_path = build_wheel_zip(plan, staging)
        wheel_snapshot, wheel_archive_validation = _verify_built_wheel(
            wheel_path,
            component_tree=component_tree,
            staging_record=staging_record,
        )

    wheel_bytes = wheel_snapshot.data
    record = {
        **_receipt_classification(plan),
        "wheel": str(wheel_path),
        "wheel_sha256": _sha256_hex(wheel_bytes),
        "wheel_size_bytes": len(wheel_bytes),
        "engine_sha": plan.engine_sha,
        "lib_dir": str(lib_dir),
        "so_count": so_count,
        "interpreted_py_count": py_count,
        "go_ssa_binary": str(plan.go_ssa_binary) if plan.go_ssa_binary else None,
        "cs_ssa_binary": str(plan.cs_ssa_binary) if plan.cs_ssa_binary else None,
        "java_helper": str(plan.java_helper) if plan.java_helper else None,
        "source_date_epoch": plan.source_date_epoch,
        "tag": f"{plan.python_tag}-{plan.abi_tag}-{plan.platform_tag}",
        "name": plan.name,
        "version": plan.version,
        "assembler": _assembler_identity(),
        "compile_policy": plan.compile_policy.evidence_record(),
        "f0_binding": f0_binding,
        "component_tree": component_tree,
        "wheel_archive_validation": wheel_archive_validation,
        "native_target_validation": native_record,
        "staging": staging_record,
        "rulepack": {
            key: staging_record.get(key)
            for key in (
                "pack",
                "pack_sha256",
                "pack_size_bytes",
                "removed_plaintext_rules",
            )
            if key in staging_record
        },
    }
    print(json.dumps(record, indent=1))
    if args.evidence_json:
        args.evidence_json.parent.mkdir(parents=True, exist_ok=True)
        args.evidence_json.write_text(json.dumps(record, indent=1) + "\n", encoding="utf-8")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
