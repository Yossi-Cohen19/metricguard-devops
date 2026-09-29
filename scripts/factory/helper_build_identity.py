#!/usr/bin/env python3
"""Bind every compiled SSA helper to the source tree it was built from.

Phase 3, 2026-07-22.  The C# offline-source-health merge landed new
``Program.cs`` behaviour while the locally built, gitignored ``mg-cs-ssa``
still came from pre-merge source.  Two independent full-suite runs reported
"green" for C# because every C# test executed that stale binary; the conflict
only surfaced after a rebuild.  Nothing in the repository asserted that a
compiled helper corresponds to the current source, so the failure mode was
silent by construction.

This module makes that correspondence checkable, with the check matched to how
each helper is delivered:

* **Tracked helpers** (``mg-go-ssa``, ``mg-java-ssa.jar``, ``mg-ts-taint.js``)
  ship as committed bytes next to their committed source. Go and Java use
  commit ordering to reject source changes newer than their binary. TypeScript
  uses a committed source/output receipt because type-only source changes can
  compile to byte-identical JavaScript and therefore have no honest Git path
  delta to record.
* **Untracked helpers** (``mg-cs-ssa``, produced locally / by the release
  factory) have no committed bytes to compare against, so the producer records
  a receipt: the SHA-256 of the exact source set the publish consumed.  A
  helper present without a matching receipt is unattested and fails.

Test files are deliberately excluded from every source set: they are not
compiled into the shipped helper, so requiring a rebuild after a test-only
edit would produce false failures and train people to ignore this gate.
"""

from __future__ import annotations

import argparse
import hashlib
import json
import os
import platform
import shutil
import subprocess
import sys
import tempfile
from dataclasses import dataclass, field
from pathlib import Path

REPO_ROOT = Path(__file__).resolve().parents[2]
RECEIPT_NAME = "helper_build_identity.json"
# Receipt schema is per helper, because only go_ssa gained a new attested
# surface. go_ssa 2 additionally persists the module dependency records embedded
# in the binary (`go version -m` `dep`/`=>` lines): schema 1 recorded toolchain,
# target/CGO and VCS metadata only, so a dependency swap — the exact axis the
# x/tools v0.46 -> v0.47 pin lives on — changed the shipped bytes without
# changing anything the receipt attested. Bumping every helper in lockstep would
# invalidate ts_ssa's receipt for a surface it does not have.
_DEFAULT_SCHEMA_VERSION = 1
_GO_SSA_SCHEMA_VERSION = 2
# Dependencies whose exact embedded version is part of the engine contract and
# must therefore be attested, cross-checked against go.mod, and pinned in go.sum.
# x/tools supplies the SSA constructor itself: v0.47.0 is what rejects
# parameterized runtime-type operands before `RuntimeTypes` and what renumbers
# aggregate temporaries, so a silent downgrade reintroduces the Round1052
# free-type-parameter panics.
_GO_ATTESTED_DEPENDENCIES: tuple[str, ...] = ("golang.org/x/tools",)
_GO_ANALYZER_GO_MOD = "metricguard/scanners/deep_scan/go/analyzer/go.mod"
_GO_ANALYZER_GO_SUM = "metricguard/scanners/deep_scan/go/analyzer/go.sum"


@dataclass(frozen=True)
class HelperSpec:
    """One compiled helper plus the source set it must correspond to."""

    name: str
    # Every binary path that ships or is executed for this helper. All present
    # ones are checked; the helper is skipped when none exist (fresh clone, CI
    # without a build stage).
    binaries: tuple[str, ...]
    # Directories/files whose content determines the compiled bytes.
    source_roots: tuple[str, ...]
    # Suffix/segment filters applied to files found under source_roots.
    source_suffixes: tuple[str, ...]
    tracked: bool
    # Receipt location for untracked helpers (relative to REPO_ROOT).
    receipt_path: str | None = None
    exclude_segments: tuple[str, ...] = field(default=())
    exclude_suffixes: tuple[str, ...] = field(default=())
    # Receipt schema this helper's attestation is written and verified against.
    schema_version: int = _DEFAULT_SCHEMA_VERSION
    # Binaries that are copies of ONE build product and must therefore be
    # byte-identical whenever more than one is present. A copy that differs was
    # not produced by the build the receipt records, so recording refuses it
    # and verification reports it (R7 Wave 3, 2026-09-29: `build-and-record
    # cs_ssa` refreshed only the canonical `mg-cs-ssa`, and a stale
    # `bin/Release/net10.0/<rid>/publish/mg-cs-ssa` left by an earlier
    # `dotnet publish` was hashed into the receipt as current).
    identical_outputs: tuple[str, ...] = field(default=())


HELPERS: dict[str, HelperSpec] = {
    "go_ssa": HelperSpec(
        name="go_ssa",
        binaries=(
            "metricguard/scanners/deep_scan/go/analyzer/mg-go-ssa",
            "metricguard/scanners/deep_scan/go/analyzer/mg-go-ssa-linux-amd64",
        ),
        source_roots=(
            "metricguard/scanners/deep_scan/go",
            "metricguard/scanners/deep_scan/go/analyzer/go_label_origin_map_sinks.json",
            "scripts/build_go_ssa.sh",
            "pyproject.toml",
        ),
        source_suffixes=(".go", ".mod", ".sum"),
        exclude_suffixes=("_test.go",),
        exclude_segments=("testdata",),
        tracked=True,
        receipt_path=(
            "metricguard/scanners/deep_scan/go/analyzer/helper_build_identity.json"
        ),
        schema_version=_GO_SSA_SCHEMA_VERSION,
    ),
    "java_ssa": HelperSpec(
        name="java_ssa",
        binaries=("metricguard/scanners/deep_scan/java/mg-java-ssa.jar",),
        source_roots=(
            "metricguard/scanners/deep_scan/java/src/main",
            "metricguard/scanners/deep_scan/java/pom.xml",
        ),
        source_suffixes=(".java", ".xml", ".properties"),
        tracked=True,
    ),
    "ts_ssa": HelperSpec(
        name="ts_ssa",
        binaries=(
            "metricguard/scanners/deep_scan/typescript/mg-ts-taint.js",
            "metricguard/scanners/deep_scan/typescript/propagators.js",
            "metricguard/scanners/deep_scan/typescript/sinks.js",
            "metricguard/scanners/deep_scan/typescript/sources.js",
            "metricguard/scanners/deep_scan/typescript/ts_type_checker.js",
        ),
        source_roots=("metricguard/scanners/deep_scan/typescript",),
        source_suffixes=(".ts", "package.json", "package-lock.json", "tsconfig.json"),
        exclude_suffixes=(".d.ts", ".test.ts"),
        exclude_segments=("node_modules",),
        tracked=True,
        # Type-only TypeScript changes can legitimately compile to identical
        # JavaScript bytes. A committed receipt represents that many-to-one
        # build result without fabricating a generated-file delta.
        receipt_path=(
            "metricguard/scanners/deep_scan/typescript/helper_build_identity.json"
        ),
    ),
    "cs_ssa": HelperSpec(
        name="cs_ssa",
        binaries=(
            "metricguard/scanners/deep_scan/csharp/mg-cs-ssa",
            # The apphost the C# tests resolve first, the managed assembly that
            # actually carries Program.cs, and the single-file publish output.
            "metricguard/scanners/deep_scan/csharp/bin/Release/net10.0/"
            "osx-arm64/mg-cs-ssa",
            "metricguard/scanners/deep_scan/csharp/bin/Release/net10.0/"
            "osx-arm64/mg-cs-ssa.dll",
            "metricguard/scanners/deep_scan/csharp/bin/Release/net10.0/"
            "osx-arm64/publish/mg-cs-ssa",
        ),
        source_roots=("metricguard/scanners/deep_scan/csharp",),
        source_suffixes=(".cs", ".csproj"),
        exclude_segments=("bin", "obj"),
        tracked=False,
        receipt_path=f"metricguard/scanners/deep_scan/csharp/{RECEIPT_NAME}",
        # The canonical helper is a copy of the single-file publish output.
        identical_outputs=(
            "metricguard/scanners/deep_scan/csharp/mg-cs-ssa",
            "metricguard/scanners/deep_scan/csharp/bin/Release/net10.0/"
            "osx-arm64/publish/mg-cs-ssa",
        ),
    ),
}


def _git(*args: str) -> str:
    result = subprocess.run(
        ("git", *args),
        cwd=REPO_ROOT,
        capture_output=True,
        text=True,
        check=False,
        timeout=120,
    )
    if result.returncode != 0:
        raise RuntimeError(
            f"git {' '.join(args)} failed ({result.returncode}): {result.stderr.strip()}"
        )
    return result.stdout


def git_available() -> bool:
    try:
        _git("rev-parse", "--git-dir")
    except (RuntimeError, FileNotFoundError, OSError):
        return False
    return True


def source_files(spec: HelperSpec) -> list[Path]:
    """Deterministic, sorted source set that determines the compiled bytes."""
    found: set[Path] = set()
    for root in spec.source_roots:
        root_path = REPO_ROOT / root
        if root_path.is_file():
            found.add(root_path)
            continue
        if not root_path.is_dir():
            continue
        for path in root_path.rglob("*"):
            if not path.is_file():
                continue
            rel_parts = path.relative_to(REPO_ROOT).parts
            if any(segment in rel_parts for segment in spec.exclude_segments):
                continue
            if any(path.name.endswith(suffix) for suffix in spec.exclude_suffixes):
                continue
            if not any(
                path.name.endswith(suffix) or path.name == suffix
                for suffix in spec.source_suffixes
            ):
                continue
            found.add(path)
    return sorted(found, key=lambda p: str(p.relative_to(REPO_ROOT)))


def source_aggregate(spec: HelperSpec) -> tuple[str, dict[str, str]]:
    """(aggregate sha256, {relative path: file sha256}) over the source set."""
    per_file: dict[str, str] = {}
    aggregate = hashlib.sha256()
    for path in source_files(spec):
        rel = str(path.relative_to(REPO_ROOT))
        digest = hashlib.sha256(path.read_bytes()).hexdigest()
        per_file[rel] = digest
        aggregate.update(rel.encode("utf-8"))
        aggregate.update(b"\0")
        aggregate.update(digest.encode("ascii"))
        aggregate.update(b"\n")
    return aggregate.hexdigest(), per_file


def present_binaries(spec: HelperSpec) -> list[Path]:
    return [REPO_ROOT / rel for rel in spec.binaries if (REPO_ROOT / rel).is_file()]


def _identical_output_problems(spec: HelperSpec, binaries: list[Path]) -> list[str]:
    """Copies of one build product that do not carry the same bytes."""
    digests = {
        str(path.relative_to(REPO_ROOT)): hashlib.sha256(path.read_bytes()).hexdigest()
        for path in binaries
        if str(path.relative_to(REPO_ROOT)) in spec.identical_outputs
    }
    if len(set(digests.values())) <= 1:
        return []
    reference, reference_digest = next(iter(digests.items()))
    return [
        f"{spec.name}: {relative} sha256 {digest[:12]} differs from {reference} "
        f"{reference_digest[:12]}; both are copies of one build product, so one of "
        f"them was not produced by the build being attested. Rebuild with "
        f"`python scripts/factory/helper_build_identity.py build-and-record "
        f"{spec.name}` or remove the stale copy."
        for relative, digest in digests.items()
        if digest != reference_digest
    ]


def _go_binary_build_metadata(path: Path) -> dict[str, object]:
    """Read the embedded Go build/VCS stamp used by the attestation gate."""
    result = subprocess.run(
        ("go", "version", "-m", str(path)),
        cwd=REPO_ROOT,
        capture_output=True,
        text=True,
        check=False,
        timeout=30,
    )
    if result.returncode != 0:
        raise RuntimeError(
            f"go version -m failed for {path}: {result.stderr.strip()}"
        )
    lines = result.stdout.splitlines()
    if not lines or ": " not in lines[0]:
        raise RuntimeError(f"go version -m returned no toolchain for {path}")
    metadata: dict[str, object] = {"go_version": lines[0].rsplit(": ", 1)[-1]}
    dependencies: dict[str, str] = {}
    for line in lines[1:]:
        fields = line.strip().split("\t")
        if len(fields) == 2 and fields[0] == "build" and "=" in fields[1]:
            key, value = fields[1].split("=", 1)
            metadata[key] = value
        elif fields and fields[0] in ("dep", "=>") and len(fields) >= 3:
            # `dep <path> <version> [h1:...]`, and `=> <path> <version> [h1:...]`
            # for a replacement. The replacement line follows the dep it
            # replaces, so recording it last is what the binary actually links.
            dependencies[fields[1]] = fields[2]
    required = ("GOOS", "GOARCH", "vcs.revision", "vcs.modified")
    missing = [key for key in required if key not in metadata]
    if missing:
        raise RuntimeError(
            f"{path}: embedded Go build stamp missing {', '.join(missing)}"
        )
    metadata["vcs.modified"] = metadata["vcs.modified"] == "true"
    metadata["dependencies"] = dict(sorted(dependencies.items()))
    return metadata


def _go_module_requirements() -> dict[str, str]:
    """Module -> version required by the analyzer's own go.mod."""
    go_mod = REPO_ROOT / _GO_ANALYZER_GO_MOD
    requirements: dict[str, str] = {}
    in_block = False
    for raw in go_mod.read_text(encoding="utf-8").splitlines():
        line = raw.split("//", 1)[0].strip()
        if not line:
            continue
        if line.startswith("require ("):
            in_block = True
            continue
        if in_block and line == ")":
            in_block = False
            continue
        if in_block:
            fields = line.split()
        elif line.startswith("require "):
            fields = line[len("require "):].split()
        else:
            continue
        if len(fields) >= 2:
            requirements[fields[0]] = fields[1]
    return requirements


def _go_sum_pins(module_path: str) -> set[str]:
    """Versions of ``module_path`` pinned by the analyzer's go.sum."""
    go_sum = REPO_ROOT / _GO_ANALYZER_GO_SUM
    versions: set[str] = set()
    for raw in go_sum.read_text(encoding="utf-8").splitlines():
        fields = raw.split()
        if len(fields) >= 3 and fields[0] == module_path:
            versions.add(fields[1].removesuffix("/go.mod"))
    return versions


def _go_dependency_problems(relative: str, metadata: dict[str, object]) -> list[str]:
    """Check the binary's EMBEDDED dependency records against go.mod + go.sum.

    The receipt used to carry toolchain/target/VCS metadata only, so a claim
    about the linked x/tools version was never validated by anything: the bytes
    contained it, but no gate compared it. Every attested dependency must be
    present in the binary, agree with the source of truth in go.mod, and be
    pinned in go.sum.
    """
    problems: list[str] = []
    embedded = metadata.get("dependencies")
    if not isinstance(embedded, dict):
        return [f"go_ssa: {relative} has no embedded module dependency records"]
    requirements = _go_module_requirements()
    for module_path in _GO_ATTESTED_DEPENDENCIES:
        required_version = requirements.get(module_path)
        if not required_version:
            problems.append(
                f"go_ssa: {_GO_ANALYZER_GO_MOD} does not require {module_path}"
            )
            continue
        embedded_version = embedded.get(module_path)
        if embedded_version is None:
            problems.append(
                f"go_ssa: {relative} does not embed {module_path}; "
                f"go.mod requires {required_version}"
            )
            continue
        if embedded_version != required_version:
            problems.append(
                f"go_ssa: {relative} embeds {module_path} {embedded_version}, "
                f"but go.mod requires {required_version}"
            )
        if embedded_version not in _go_sum_pins(module_path):
            problems.append(
                f"go_ssa: {module_path} {embedded_version} embedded in {relative} "
                f"is not pinned in {_GO_ANALYZER_GO_SUM}"
            )
    return problems


def _go_build_provenance(spec: HelperSpec, binaries: list[Path]) -> dict[str, object]:
    head = _git("rev-parse", "HEAD").strip()
    outputs = {
        str(path.relative_to(REPO_ROOT)): _go_binary_build_metadata(path)
        for path in binaries
    }
    for relative, metadata in outputs.items():
        if metadata.get("vcs.modified") is not False:
            raise RuntimeError(
                f"{spec.name}: {relative} was built from a dirty tree "
                "(embedded vcs.modified=true); refusing to attest"
            )
        if metadata.get("vcs.revision") != head:
            raise RuntimeError(
                f"{spec.name}: {relative} embeds vcs.revision="
                f"{metadata.get('vcs.revision')}, expected clean build HEAD {head}"
            )
        dependency_problems = _go_dependency_problems(relative, metadata)
        if dependency_problems:
            raise RuntimeError("; ".join(dependency_problems))
    return {
        "source_vcs_revision": head,
        "attested_dependencies": {
            module_path: _go_module_requirements().get(module_path, "")
            for module_path in _GO_ATTESTED_DEPENDENCIES
        },
        "outputs": outputs,
    }


def record(spec: HelperSpec) -> Path:
    """Write the build-identity receipt immediately after a successful build."""
    if spec.receipt_path is None:
        raise ValueError(f"{spec.name} has no receipt path")
    binaries = present_binaries(spec)
    if not binaries:
        raise FileNotFoundError(f"{spec.name}: no built binary to attest")
    if spec.tracked and len(binaries) != len(spec.binaries):
        present = {str(path.relative_to(REPO_ROOT)) for path in binaries}
        missing = [path for path in spec.binaries if path not in present]
        raise FileNotFoundError(
            f"{spec.name}: generated outputs missing after build: {', '.join(missing)}"
        )
    divergent = _identical_output_problems(spec, binaries)
    if divergent:
        raise RuntimeError("refusing to attest: " + "; ".join(divergent))
    aggregate, per_file = source_aggregate(spec)
    receipt = {
        "schema_version": spec.schema_version,
        "helper": spec.name,
        "source_aggregate_sha256": aggregate,
        "source_files": per_file,
        "binaries": {
            str(path.relative_to(REPO_ROOT)): hashlib.sha256(
                path.read_bytes()
            ).hexdigest()
            for path in binaries
        },
    }
    if spec.name == "go_ssa":
        receipt["go_build_provenance"] = _go_build_provenance(spec, binaries)
    out = REPO_ROOT / spec.receipt_path
    out.write_text(json.dumps(receipt, indent=2, sort_keys=True) + "\n", encoding="utf-8")
    return out


def _verify_tracked(spec: HelperSpec, binaries: list[Path]) -> list[str]:
    problems: list[str] = []
    if not git_available():
        return problems
    bin_pathspecs = [str(p.relative_to(REPO_ROOT)) for p in binaries]
    src_pathspecs = [
        str(p.relative_to(REPO_ROOT)) for p in source_files(spec)
    ]
    if not src_pathspecs:
        return problems

    binary_commit = _git(
        "log", "-1", "--format=%H", "--", *bin_pathspecs
    ).strip()
    if not binary_commit:
        problems.append(
            f"{spec.name}: tracked binaries {bin_pathspecs} have no commit history"
        )
        return problems

    # Any source-touching commit AFTER the binary's last commit means the
    # committed binary predates the committed source it is supposed to
    # implement. `A..HEAD` excludes A itself, so a rebuild committed together
    # with its source change is correctly accepted.
    later = _git(
        "rev-list", f"{binary_commit}..HEAD", "--", *src_pathspecs
    ).split()
    if later:
        problems.append(
            f"{spec.name}: source changed in {len(later)} commit(s) after the last "
            f"binary commit {binary_commit[:9]} (newest {later[0][:9]}); the "
            f"committed helper predates its source. Rebuild the helper and commit "
            f"the new bytes."
        )

    # Uncommitted source edits with no matching uncommitted binary edit.
    dirty_src = [
        line[3:]
        for line in _git("status", "--porcelain", "--", *src_pathspecs).splitlines()
        if line.strip()
    ]
    dirty_bin = [
        line[3:]
        for line in _git("status", "--porcelain", "--", *bin_pathspecs).splitlines()
        if line.strip()
    ]
    if dirty_src and not dirty_bin:
        problems.append(
            f"{spec.name}: uncommitted source changes ({', '.join(sorted(dirty_src))}) "
            f"with an unmodified compiled helper. Rebuild before relying on any "
            f"{spec.name} test result."
        )
    return problems


def _verify_receipt(spec: HelperSpec, binaries: list[Path]) -> list[str]:
    problems: list[str] = []
    assert spec.receipt_path is not None
    if spec.tracked and len(binaries) != len(spec.binaries):
        present = {str(path.relative_to(REPO_ROOT)) for path in binaries}
        missing = [path for path in spec.binaries if path not in present]
        problems.append(
            f"{spec.name}: required generated outputs are missing: {', '.join(missing)}"
        )
    receipt_file = REPO_ROOT / spec.receipt_path
    if not receipt_file.is_file():
        problems.append(
            f"{spec.name}: built helper present ("
            f"{', '.join(str(p.relative_to(REPO_ROOT)) for p in binaries)}) but no "
            f"build-identity receipt at {spec.receipt_path}. Run "
            f"`python scripts/factory/helper_build_identity.py record {spec.name}` "
            f"immediately after the build that produced it."
        )
        return problems
    try:
        receipt = json.loads(receipt_file.read_text(encoding="utf-8"))
    except (OSError, json.JSONDecodeError) as exc:
        problems.append(f"{spec.name}: unreadable receipt {spec.receipt_path}: {exc}")
        return problems
    if not isinstance(receipt, dict):
        return [f"{spec.name}: receipt must be an object"]
    if receipt.get("helper") != spec.name:
        problems.append(f"{spec.name}: receipt helper identity mismatch")
    if (type(receipt.get("schema_version")) is not int
            or receipt.get("schema_version") != spec.schema_version):
        problems.append(
            f"{spec.name}: receipt schema_version={receipt.get('schema_version')!r} "
            f"is not {spec.schema_version}"
        )
        return problems

    aggregate, per_file = source_aggregate(spec)
    if receipt.get("source_files") != per_file:
        problems.append(f"{spec.name}: receipt source_files differs from the exact source map")
    if receipt.get("source_aggregate_sha256") != aggregate:
        recorded = receipt.get("source_files")
        if not isinstance(recorded, dict):
            recorded = {}
        changed = sorted(
            set(recorded) ^ set(per_file)
            | {name for name in set(recorded) & set(per_file)
               if recorded[name] != per_file[name]}
        )
        problems.append(
            f"{spec.name}: compiled helper was built from a different source set "
            f"(receipt {str(receipt.get('source_aggregate_sha256'))[:12]} != current "
            f"{aggregate[:12]}); differing files: {', '.join(changed) or 'unknown'}. "
            f"Every {spec.name} test result is meaningless until the helper is "
            f"rebuilt and re-recorded."
        )

    # A receipt that hashes every present copy cannot tell a stale copy from a
    # fresh one; copies of one product must agree with each other as well.
    problems.extend(_identical_output_problems(spec, binaries))
    recorded_binaries = receipt.get("binaries")
    if not isinstance(recorded_binaries, dict):
        return problems + [f"{spec.name}: receipt binaries must be an object"]
    if set(recorded_binaries) - set(spec.binaries):
        problems.append(f"{spec.name}: receipt contains unknown binary outputs")
    for path in binaries:
        rel = str(path.relative_to(REPO_ROOT))
        if rel not in recorded_binaries:
            problems.append(
                f"{spec.name}: receipt does not attest required output {rel}"
            )
            continue
        actual = hashlib.sha256(path.read_bytes()).hexdigest()
        if actual != recorded_binaries[rel]:
            problems.append(
                f"{spec.name}: {rel} sha256 {actual[:12]} does not match the "
                f"receipted {str(recorded_binaries[rel])[:12]}; the binary changed "
                f"without a re-recorded build identity."
            )
    if spec.name == "go_ssa":
        provenance = receipt.get("go_build_provenance")
        if not isinstance(provenance, dict):
            problems.append(
                "go_ssa: receipt lacks embedded Go build/VCS provenance"
            )
            return problems
        source_revision = provenance.get("source_vcs_revision")
        recorded_outputs = provenance.get("outputs")
        if not isinstance(source_revision, str) or not isinstance(
            recorded_outputs, dict
        ):
            problems.append("go_ssa: malformed Go build/VCS provenance")
            return problems
        for path in binaries:
            rel = str(path.relative_to(REPO_ROOT))
            try:
                actual_metadata = _go_binary_build_metadata(path)
            except RuntimeError as exc:
                problems.append(str(exc))
                continue
            recorded_metadata = recorded_outputs.get(rel)
            if actual_metadata != recorded_metadata:
                problems.append(
                    f"go_ssa: {rel} embedded Go build metadata differs from receipt"
                )
            if actual_metadata.get("vcs.modified") is not False:
                problems.append(
                    f"go_ssa: {rel} embeds vcs.modified=true; dirty builds cannot attest"
                )
            if actual_metadata.get("vcs.revision") != source_revision:
                problems.append(
                    f"go_ssa: {rel} embeds {actual_metadata.get('vcs.revision')}, "
                    f"not receipted source revision {source_revision}"
                )
            problems.extend(_go_dependency_problems(rel, actual_metadata))
        # The receipt must also state the attested dependency versions, and
        # they must still be the ones go.mod requires: comparing binaries
        # against a receipt that never named a version would pass a coordinated
        # downgrade of both.
        recorded_dependencies = provenance.get("attested_dependencies")
        if not isinstance(recorded_dependencies, dict):
            problems.append("go_ssa: receipt lacks attested dependency versions")
        else:
            requirements = _go_module_requirements()
            for module_path in _GO_ATTESTED_DEPENDENCIES:
                recorded_version = recorded_dependencies.get(module_path)
                required_version = requirements.get(module_path)
                if recorded_version != required_version:
                    problems.append(
                        f"go_ssa: receipt attests {module_path} "
                        f"{recorded_version!r}, but go.mod requires "
                        f"{required_version!r}"
                    )
        if git_available() and isinstance(source_revision, str):
            try:
                _git("cat-file", "-e", f"{source_revision}^{{commit}}")
                changed_after_build = _git(
                    "diff",
                    "--name-only",
                    f"{source_revision}..HEAD",
                    "--",
                    *[str(path.relative_to(REPO_ROOT)) for path in source_files(spec)],
                ).splitlines()
            except RuntimeError as exc:
                problems.append(f"go_ssa: invalid source VCS identity: {exc}")
            else:
                if changed_after_build:
                    problems.append(
                        "go_ssa: source changed after embedded build revision "
                        f"{source_revision[:12]}: {', '.join(changed_after_build)}"
                    )
    return problems


def verify(spec: HelperSpec, *, required: bool = False) -> list[str]:
    """Return human-readable problems; empty means the helper is attested."""
    binaries = present_binaries(spec)
    if not binaries:
        if required:
            return [f"{spec.name}: required helper is absent"]
        return []
    if required and not source_files(spec):
        return [f"{spec.name}: required source set is empty"]
    if required and any(path.stat().st_size == 0 for path in binaries):
        return [f"{spec.name}: required helper is empty"]
    if spec.receipt_path is not None:
        return _verify_receipt(spec, binaries)
    return _verify_tracked(spec, binaries)


def _host_dotnet_rid() -> str:
    """The .NET runtime identifier `build-and-record cs_ssa` publishes for."""
    system = {"darwin": "osx", "linux": "linux"}.get(sys.platform)
    architecture = {"arm64": "arm64", "aarch64": "arm64", "x86_64": "x64"}.get(
        platform.machine().lower()
    )
    if system is None or architecture is None:
        raise ValueError("cs_ssa: unsupported native build platform")
    return f"{system}-{architecture}"


def _cs_bundle_targets(spec: HelperSpec, rid: str) -> list[str]:
    """Where one `rid` publish is installed: the canonical path, plus every
    present copy of the bundle that lives in that RID's output directory."""
    canonical = spec.binaries[0]
    return [canonical] + [
        relative
        for relative in spec.identical_outputs
        if relative != canonical
        and relative in spec.binaries
        and f"/{rid}/" in relative
        and (REPO_ROOT / relative).is_file()
    ]


def build_and_record(spec: HelperSpec) -> Path:
    """Build a receipt-backed tracked helper and attest the exact result."""
    if spec.name == "ts_ssa":
        build_dir = REPO_ROOT / "metricguard/scanners/deep_scan/typescript"
        subprocess.run(
            ("npm", "run", "build", "--silent"),
            cwd=build_dir,
            check=True,
            timeout=300,
        )
        return record(spec)
    if spec.name == "cs_ssa":
        rid = _host_dotnet_rid()
        with tempfile.TemporaryDirectory(prefix="mg-cs-ssa-build-") as temporary:
            output = Path(temporary) / "publish"
            build_env = os.environ.copy()
            build_env["DOTNET_CLI_HOME"] = str(Path(temporary) / "dotnet-home")
            build_env["DOTNET_CLI_TELEMETRY_OPTOUT"] = "1"
            subprocess.run(
                ("dotnet", "publish", "-c", "Release", "--self-contained", "true",
                 "-r", rid, "-p:PublishSingleFile=true",
                 "-p:PublishReadyToRun=false", "-o", str(output)),
                cwd=REPO_ROOT / "metricguard/scanners/deep_scan/csharp",
                env=build_env, check=True, timeout=600,
            )
            binary = output / "mg-cs-ssa"
            if not binary.is_file() or binary.stat().st_size == 0:
                raise FileNotFoundError("cs_ssa: publish did not produce a nonempty helper")
            # Every present copy of the bundle for this RID is refreshed from
            # this one publish, so the receipt attests bytes this run built.
            for relative in _cs_bundle_targets(spec, rid):
                shutil.copy2(binary, REPO_ROOT / relative)
        # The build step writes this RID's output directory; any attested
        # output outside it (another RID's leftovers) was not built here.
        foreign = [
            str(path.relative_to(REPO_ROOT))
            for path in present_binaries(spec)
            if str(path.relative_to(REPO_ROOT)) != spec.binaries[0]
            and f"/{rid}/" not in str(path.relative_to(REPO_ROOT))
        ]
        if foreign:
            raise RuntimeError(
                f"cs_ssa: refusing to attest outputs this {rid} build did not "
                f"produce: {', '.join(foreign)}"
            )
        return record(spec)
    if spec.name == "go_ssa":
        if len(spec.binaries) != 2:
            raise ValueError("go_ssa: atomic build requires exactly two tracked outputs")
        build_script = REPO_ROOT / "scripts/build_go_ssa.sh"
        with tempfile.TemporaryDirectory(prefix="mg-go-ssa-build-") as temporary:
            temporary_dir = Path(temporary)
            host_output = temporary_dir / "mg-go-ssa"
            linux_output = temporary_dir / "mg-go-ssa-linux-amd64"
            base_env = os.environ.copy()
            base_env.setdefault("GOTOOLCHAIN", "local")
            subprocess.run(
                (str(build_script), str(host_output)),
                cwd=REPO_ROOT,
                env=base_env,
                check=True,
                timeout=600,
            )
            linux_env = base_env | {
                "GOOS": "linux",
                "GOARCH": "amd64",
                "CGO_ENABLED": "0",
            }
            subprocess.run(
                (str(build_script), str(linux_output)),
                cwd=REPO_ROOT,
                env=linux_env,
                check=True,
                timeout=600,
            )
            outputs = (host_output, linux_output)
            if any(not output.is_file() or output.stat().st_size == 0 for output in outputs):
                raise FileNotFoundError("go_ssa: build did not produce both non-empty outputs")
            for output, relative_target in zip(outputs, spec.binaries, strict=True):
                os.replace(output, REPO_ROOT / relative_target)
        return record(spec)
    raise ValueError(f"{spec.name}: no atomic build-and-record recipe")


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    sub = parser.add_subparsers(dest="command", required=True)
    rec = sub.add_parser("record", help="write an untracked helper's receipt")
    rec.add_argument(
        "helper",
        choices=sorted(name for name, spec in HELPERS.items() if not spec.tracked),
    )
    build_rec = sub.add_parser(
        "build-and-record",
        help="atomically build and attest a receipt-backed tracked helper",
    )
    build_rec.add_argument("helper", choices=["go_ssa", "ts_ssa", "cs_ssa"])
    ver = sub.add_parser("verify", help="verify helpers against the current source")
    ver.add_argument("helper", nargs="*", choices=sorted(HELPERS), default=None)
    ver.add_argument("--required", action="store_true", help="fail on absent helpers")
    args = parser.parse_args(argv)

    if args.command == "record":
        out = record(HELPERS[args.helper])
        print(f"recorded {out.relative_to(REPO_ROOT)}")
        return 0
    if args.command == "build-and-record":
        out = build_and_record(HELPERS[args.helper])
        print(f"built and recorded {out.relative_to(REPO_ROOT)}")
        return 0

    names = args.helper or sorted(HELPERS)
    failed = False
    for name in names:
        problems = verify(HELPERS[name], required=args.required)
        if problems:
            failed = True
            for problem in problems:
                print(f"FAIL {problem}", file=sys.stderr)
        else:
            state = "no binary present" if not present_binaries(HELPERS[name]) else "OK"
            print(f"PASS {name}: {state}")
    return 1 if failed else 0


if __name__ == "__main__":
    raise SystemExit(main())
