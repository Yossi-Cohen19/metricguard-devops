#!/usr/bin/env python3
"""Bind compiled SSA helpers to controlled builds and measured reader behaviour.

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
  a receipt and embeds the source-map digest and Git identity in the managed
  assembly. Verification reads that DLL and the bundled assembly independently
  of the receipt. Missing or mismatched embedded identity refuses attestation.

Test files are deliberately excluded from every source set: they are not
compiled into the shipped helper, so requiring a rebuild after a test-only
edit would produce false failures and train people to ignore this gate.
"""

from __future__ import annotations

import argparse
import base64
import hashlib
import json
import os
import platform
import re
import shutil
import stat
import struct
import subprocess
import sys
import tempfile
import xml.etree.ElementTree as ET
import zipfile
import zlib
from dataclasses import dataclass, field
from pathlib import Path
from xml.parsers import expat
from zipfile import ZipFile

REPO_ROOT = Path(__file__).resolve().parents[2]
RECEIPT_NAME = "helper_build_identity.json"
# Receipt schema is per helper. C# schema 5 adds a byte-bound native capability
# result to the compiler-authored source and hermetic build-input identity.
# C# schema 2 first required compiler-authored source
# identity; Go schema 2 additionally persists the module dependency records embedded
# in the binary (`go version -m` `dep`/`=>` lines): schema 1 recorded toolchain,
# target/CGO and VCS metadata only, so a dependency swap — the exact axis the
# x/tools v0.46 -> v0.47 pin lives on — changed the shipped bytes without
# changing anything the receipt attested. Bumping every helper in lockstep would
# invalidate ts_ssa's receipt for a surface it does not have. Schema 3 requires
# the factory's controlled environment and content-bound GOROOT provenance.
# Schema 4 added a verified private module snapshot as defence in depth.
# Schema 5 states the accidental/environmental drift threat model and requires
# a real-loader capability receipt for the exact installed native binary.
# Before/after file hashes cannot attest bytes read by a compiler against an
# adversary running as the builder's own user who changes and restores inputs.
_DEFAULT_SCHEMA_VERSION = 1
_GO_SSA_SCHEMA_VERSION = 5
# Dependencies whose exact embedded version is part of the engine contract and
# must therefore be attested, cross-checked against go.mod, and pinned in go.sum.
# x/tools supplies the SSA constructor itself: v0.47.0 is what rejects
# parameterized runtime-type operands before `RuntimeTypes` and what renumbers
# aggregate temporaries, so a silent downgrade reintroduces the Round1052
# free-type-parameter panics.
_GO_ATTESTED_DEPENDENCIES: tuple[str, ...] = ("golang.org/x/tools",)
_GO_ANALYZER_GO_MOD = "metricguard/scanners/deep_scan/go/analyzer/go.mod"
_GO_ANALYZER_GO_SUM = "metricguard/scanners/deep_scan/go/analyzer/go.sum"
_GO_READER_EVIDENCE = "metricguard/data/go_reader_probe.json"
_GO_READER_VERSIONS = {"1.27.0": 4, "1.27.1": 4, "1.27.2": 5, "1.27.3": 5}
_GO_THREAT_MODEL = {
    "scope": "accidental_and_environmental_drift",
    "guards": ["stale_outputs", "wrong_toolchain", "unverified_or_changed_modules", "inherited_flags_and_overlays"],
    "excludes": ["adversary_running_as_builder_user_editing_and_restoring_inputs_mid_compile"],
    "limitation": "File-based provenance cannot prove which bytes a same-user adversary fed the compiler.",
}

# Closed input policy, derived from Go's internal/cfg.KnownEnv and `help build`.
# All nonrecipe GOFLAGS are refused (including future flags), rather than
# attempting to enumerate just the currently known source substitutions.
_GO_FLAGS = "-mod=readonly"
_GO_FIXED_ENV = {
    "GOFLAGS": _GO_FLAGS, "GOENV": "off", "GOTOOLCHAIN": "local",
    "GOWORK": "off", "GO111MODULE": "on", "GOEXPERIMENT": "",
    "GOFIPS140": "off", "GODEBUG": "", "GOCACHEPROG": "",
    "CGO_ENABLED": "0", "GOPROXY": "off", "GOSUMDB": "off",
    "GOTELEMETRY": "off",
}
_GO_LOCATION_ENV = {"GOCACHE", "GOMODCACHE", "GOPATH", "GOTMPDIR"}
_GO_TRANSPORT_ENV = {
    "GOAUTH", "GOBIN", "GOINSECURE", "GONOPROXY", "GONOSUMDB", "GOPRIVATE",
    "GOPROXY", "GOSUMDB", "GOVCS", "GOENV", "GOTELEMETRY", "GO_BIN", "GONOSUMCHECK",
} | _GO_LOCATION_ENV
_GO_NATIVE_TOOLS = {"AR", "CC", "CXX", "FC", "PKG_CONFIG", "GCCGO", "GCCGOTOOLDIR"}


def _go_refuse_inputs(values: dict, defaults: dict, origin: str) -> None:
    """Check raw settings too: an environment override must not hide a GOENV input."""
    for key, value in values.items():
        if not value or key in _GO_TRANSPORT_ENV:
            continue
        if origin == "go env" and key == "GOGCCFLAGS":
            # Informational output contains a fresh random go-build TMPDIR;
            # it is never forwarded and both actual builds disable CGO.
            continue
        if key == "GOFLAGS":
            allowed = value in ("-mod=mod", _GO_FLAGS)
        elif key in _GO_FIXED_ENV:
            allowed = value == _GO_FIXED_ENV[key] or (
                origin == "go env" and key == "CGO_ENABLED" and value == defaults.get(key)
            )
        elif key.startswith(("GO", "CGO_")) or key in _GO_NATIVE_TOOLS:
            allowed = key in defaults and value == defaults[key]
        else:
            continue
        if not allowed:
            raise RuntimeError(f"go_ssa: controlled build refuses {origin} {key}={value!r}")


def _go_root_identity(root: Path) -> dict:
    """Bind compiler, linker, assembler, standard-library source and root defaults.

    Include names and bytes (including symlink targets); reject links leaving
    the installation. No machine-local timestamps or build-cache entries.
    """
    digest = hashlib.sha256()
    for name in ("VERSION", "go.env", "bin", "pkg", "src", "lib"):
        base = root / name
        paths = [base] if base.is_file() else sorted(base.rglob("*"))
        for path in paths:
            if not path.resolve().is_relative_to(root):
                raise RuntimeError(f"go_ssa: GOROOT input escapes installation: {path}")
            if path.is_symlink():
                digest.update(str(path.relative_to(root)).encode() + b"\0link\0" + os.readlink(path).encode() + b"\0")
            if path.is_file():
                digest.update(str(path.relative_to(root)).encode() + b"\0")
                digest.update(hashlib.sha256(path.read_bytes()).digest())
    return {"version": (root / "VERSION").read_text().splitlines()[0], "sha256": digest.hexdigest()}


def _go_boundary_policy(root: Path) -> dict:
    return {
        "schema_version": 1,
        "recipe": "go_factory_modules_and_reader_probe_v3",
        "threat_model": _GO_THREAT_MODEL,
        "script_sha256": hashlib.sha256((root / "scripts/build_go_ssa.sh").read_bytes()).hexdigest(),
        "fixed_environment": _GO_FIXED_ENV,
        "arguments": ["-trimpath", "-pgo=off", "-buildvcs=true", "-ldflags=-s -w -X main.Version=<project.version>", "."],
    }


def _prepare_go_build() -> tuple[dict[str, str], dict]:
    # This first check needs no subprocess; in particular the review overlay
    # refuses before either output or its receipt can be touched.
    _go_refuse_inputs({"GOFLAGS": os.environ.get("GOFLAGS", "")}, {}, "inherited environment")
    selected = shutil.which(os.environ.get("GO_BIN", "go"))
    if not selected:
        raise RuntimeError("go_ssa: selected Go executable is unavailable")
    executable = Path(selected).resolve()
    root = executable.parent.parent
    base = {key: os.environ[key] for key in ("HOME", "TMPDIR", "TMP", "TEMP") if key in os.environ}
    base["PATH"] = f"{executable.parent}:/usr/bin:/bin:/usr/sbin:/sbin"
    query_env = base | {"GOENV": "off", "GOTOOLCHAIN": "local", "GOTELEMETRY": "off"}

    def query(env: dict) -> dict:
        result = subprocess.run(
            (str(executable), "env", "-json"), cwd=REPO_ROOT / Path(_GO_ANALYZER_GO_MOD).parent,
            env=env, check=True, capture_output=True, text=True, timeout=30,
        )
        return json.loads(result.stdout)

    defaults = query(query_env)
    _go_refuse_inputs(defaults, defaults, "go env")
    if Path(defaults["GOROOT"]).resolve() != root:
        raise RuntimeError("go_ssa: selected Go executable does not use its own GOROOT")
    # Recheck inherited native target/root settings against the selected tool.
    _go_refuse_inputs(dict(os.environ), defaults, "inherited environment")
    effective = query(base | {key: value for key, value in os.environ.items() if key.startswith(("GO", "CGO_")) or key in _GO_NATIVE_TOOLS} | {"GOTOOLCHAIN": "local", "GOTELEMETRY": "off", "GOPROXY": "off"})
    env_file = effective.get("GOENV")
    if env_file and env_file != "off" and Path(env_file).exists():
        for line in Path(env_file).read_text().splitlines():
            if not line.strip() or line.startswith("#"):
                continue
            key, separator, value = line.partition("=")
            if not separator:
                raise RuntimeError("go_ssa: malformed GOENV file")
            _go_refuse_inputs({key: value}, defaults, "GOENV file")
    # Effective defaults include settings from GOROOT/go.env, even GOENV=off.
    _go_refuse_inputs(effective, defaults, "go env")
    for manifest in (_GO_ANALYZER_GO_MOD, _GO_ANALYZER_GO_SUM):
        if _git("show", f"HEAD:{manifest}").encode() != (REPO_ROOT / manifest).read_bytes():
            raise RuntimeError(f"go_ssa: controlled build requires committed {manifest}; uncommitted replacements/inputs refused")
    analyzer = REPO_ROOT / Path(_GO_ANALYZER_GO_MOD).parent
    if any((parent / "vendor").exists() for parent in (analyzer, *analyzer.parents) if parent.is_relative_to(REPO_ROOT)):
        raise RuntimeError("go_ssa: controlled build refuses vendor/ inputs")
    env = base | {key: os.environ[key] for key in _GO_LOCATION_ENV if key in os.environ} | _GO_FIXED_ENV | {
        "GOROOT": str(root), "GO_BIN": str(executable),
        "GOOS": defaults["GOHOSTOS"], "GOARCH": defaults["GOHOSTARCH"],
    }
    # The live cache is only a snapshot source, never a compile input.
    controlled = query(env)
    if controlled["GOROOT"] != str(root):
        raise RuntimeError("go_ssa: controlled GOROOT differs")
    _go_refuse_inputs(controlled, defaults, "go env")
    env["GOMODCACHE"] = controlled["GOMODCACHE"]
    return env, {
        "policy": _go_boundary_policy(REPO_ROOT), "goroot": _go_root_identity(root),
        "host_target": [defaults["GOHOSTOS"], defaults["GOHOSTARCH"]],
        "discarded_transport_environment": {
            key: value for key, value in sorted(os.environ.items())
            if key in _GO_TRANSPORT_ENV - _GO_LOCATION_ENV - {"GO_BIN"}
        },
    }


def _go_h1(files: dict[str, bytes]) -> str:
    """Go x/mod/sumdb/dirhash.Hash1, also used for go.mod checksums."""
    digest = hashlib.sha256()
    for name, content in sorted(files.items()):
        if "\n" in name:
            raise RuntimeError("go_ssa: newline in module input filename")
        digest.update(f"{hashlib.sha256(content).hexdigest()}  {name}\n".encode())
    return "h1:" + base64.b64encode(digest.digest()).decode()


def _go_cache_escape(value: str) -> str:
    return "".join("!" + char.lower() if char.isupper() else char for char in value)


def _go_module_list(env: dict[str, str]) -> list[dict]:
    # The full module graph includes dependencies of dependency TESTS, which
    # need not be downloaded/pinned by this build. Enumerate actual packages
    # for BOTH outputs instead, without compiling or downloading anything.
    modules = {}
    for target in (env, env | {"GOOS": "linux", "GOARCH": "amd64"}):
        result = subprocess.run(
            (env["GO_BIN"], "list", "-deps", "-json", "."),
            cwd=REPO_ROOT / Path(_GO_ANALYZER_GO_MOD).parent,
            env=target, check=True, capture_output=True, text=True, timeout=120,
        )
        remaining = result.stdout.lstrip()
        while remaining:
            package, end = json.JSONDecoder().raw_decode(remaining)
            remaining = remaining[end:].lstrip()
            module = package.get("Module", {})
            if module.get("Replace") or package.get("Error"):
                raise RuntimeError("go_ssa: replaced or unavailable build module")
            if module and not module.get("Main"):
                modules[module["Path"]] = {"path": module["Path"], "version": module["Version"]}
    if not modules:
        raise RuntimeError("go_ssa: empty build module set")
    return [modules[path] for path in sorted(modules)]


def _go_module_binding(cache: Path, modules: list[dict]) -> dict:
    """Verify BOTH actual zip contents and extracted trees, never ziphash hints.

    Go reuses extracted directories without hashing them at compile time.
    Hash the private copies again after both compiles, before publishing output.
    """
    pins = {}
    for line in (REPO_ROOT / _GO_ANALYZER_GO_SUM).read_text().splitlines():
        path, version, checksum = line.split()
        pins[path, version] = checksum
    records = []
    for module in modules:
        path, version = module["path"], module["version"]
        escaped_path, escaped_version = _go_cache_escape(path), _go_cache_escape(version)
        tree = cache / f"{escaped_path}@{escaped_version}"
        archive = cache / "cache/download" / escaped_path / "@v" / f"{escaped_version}.zip"
        mod_file = archive.with_suffix(".mod")
        # Cache entries cannot redirect compilation outside the snapshot.
        for base in (tree, archive, mod_file, archive.with_suffix(".info")):
            if base.is_symlink() or not base.resolve().is_relative_to(cache.resolve()) or not base.exists():
                raise RuntimeError(f"go_ssa: missing or redirected module input: {base}")
        files = {}
        prefix = f"{path}@{version}/"
        for source in sorted(tree.rglob("*")):
            mode = source.lstat().st_mode
            if stat.S_ISDIR(mode):
                continue
            if not stat.S_ISREG(mode):
                raise RuntimeError(f"go_ssa: nonregular module input: {source}")
            files[prefix + source.relative_to(tree).as_posix()] = source.read_bytes()
        tree_h1 = _go_h1(files)
        with ZipFile(archive) as zipped:
            names = zipped.namelist()
            if len(names) != len(set(names)) or any(not name.startswith(prefix) for name in names):
                raise RuntimeError(f"go_ssa: malformed module archive: {archive}")
            zip_h1 = _go_h1({name: zipped.read(name) for name in names})
        mod_h1 = _go_h1({"go.mod": mod_file.read_bytes()})
        if tree_h1 != pins.get((path, version)) or zip_h1 != tree_h1 or mod_h1 != pins.get((path, version + "/go.mod")):
            raise RuntimeError(f"go_ssa: module zip/tree differs from go.sum: {path}@{version}")
        records.append({"path": path, "version": version, "tree_h1": tree_h1, "zip_h1": zip_h1, "go_mod_h1": mod_h1})
    return {
        "modules": records,
        "sha256": hashlib.sha256(json.dumps(records, sort_keys=True, separators=(",", ":")).encode()).hexdigest(),
    }


def _snapshot_go_modules(env: dict[str, str], private: Path) -> dict:
    modules = _go_module_list(env)
    cache = Path(env["GOMODCACHE"])
    verified = _go_module_binding(cache, modules)
    private.mkdir()
    for module in modules:
        path, version = _go_cache_escape(module["path"]), _go_cache_escape(module["version"])
        tree = Path(f"{path}@{version}")
        shutil.copytree(cache / tree, private / tree, symlinks=True)
        for extension in ("mod", "info", "zip", "ziphash"):
            relative = Path("cache/download") / path / "@v" / f"{version}.{extension}"
            target = private / relative
            target.parent.mkdir(parents=True, exist_ok=True)
            # ziphash is only a Go cache hint; write our verified value.
            if extension == "ziphash":
                target.write_text(next(row["tree_h1"] for row in verified["modules"] if row["path"] == module["path"]))
            else:
                shutil.copyfile(cache / relative, target, follow_symlinks=False)
    if _go_module_binding(private, modules) != verified:
        raise RuntimeError("go_ssa: module inputs changed while snapshotting")
    for entry in sorted(private.rglob("*"), reverse=True):
        entry.chmod(0o555 if entry.is_dir() else 0o444)
    private.chmod(0o555)
    return verified


def _go_module_binding_problems(root: Path, binding: dict) -> list[str]:
    """Portable receipt validation: the builder's temporary cache is gone."""
    try:
        records = binding["modules"]
        if not isinstance(records, list) or not records:
            return ["go: missing module content binding"]
        if records != sorted(records, key=lambda row: row["path"]) or len({row["path"] for row in records}) != len(records):
            return ["go: invalid module content set"]
        pins = {tuple(line.split()[:2]): line.split()[2] for line in (root / _GO_ANALYZER_GO_SUM).read_text().splitlines()}
        for row in records:
            if set(row) != {"path", "version", "tree_h1", "zip_h1", "go_mod_h1"} or (
                row["tree_h1"] != pins.get((row["path"], row["version"]))
                or row["zip_h1"] != row["tree_h1"]
                or row["go_mod_h1"] != pins.get((row["path"], row["version"] + "/go.mod"))
            ):
                return ["go: module content binding differs from go.sum"]
        if hashlib.sha256(json.dumps(records, sort_keys=True, separators=(",", ":")).encode()).hexdigest() != binding["sha256"]:
            return ["go: module content set digest differs"]
    except (OSError, KeyError, TypeError, ValueError):
        return ["go: missing or malformed module content binding"]
    return []


def _go_reader_archives(root: Path) -> tuple[str, list[dict]]:
    """Validate the retained compiler bytes, independently of reported success."""
    raw = (root / _GO_READER_EVIDENCE).read_bytes()
    evidence = json.loads(raw)
    rows = []
    for compiler, version in _GO_READER_VERSIONS.items():
        archive = base64.b64decode(evidence["archives"][compiler], validate=True)
        offset = archive.index(b"\n$$B\nu") + 6
        digest = hashlib.sha256(archive).hexdigest()
        measured = next(row for row in evidence["probe_results"] if row["compiler"] == compiler)
        if (
            int.from_bytes(archive[offset:offset + 4], "little") != version
            or measured["archive_sha256"] != digest
            or measured["export_data_version"] != version
            or not re.search(rb"go object [^\n]+ go" + re.escape(compiler.encode()) + rb" ", archive)
        ):
            raise ValueError(f"go_ssa: retained compiler archive differs: {compiler}")
        rows.append({"compiler": compiler, "export_data_version": version, "archive_sha256": digest, "archive": archive})
    return hashlib.sha256(raw).hexdigest(), rows


def _go_reader_stats_pass(result: dict, *, negative: bool) -> bool:
    if type(result.get("exit")) is not int or result["exit"] != 0:
        return False
    stats = result.get("stats")
    if not isinstance(stats, dict) or any(type(stats.get(key)) is not int for key in (
        "packages_loaded", "type_check_errors", "production_analysis_failure_count",
    )) or stats["packages_loaded"] <= 0:
        return False
    if negative:
        return stats["type_check_errors"] > 0 and stats["production_analysis_failure_count"] > 0
    return stats.get("analysis_status") == "ok" and stats["type_check_errors"] == 0 and stats["production_analysis_failure_count"] == 0


def _go_reader_probe_problems(root: Path, binary: Path, probe: dict) -> list[str]:
    """Admission is for these installed bytes, never for an earlier link stamp."""
    try:
        evidence_sha, archives = _go_reader_archives(root)
        if (
            probe["schema_version"] != 1 or probe["protocol"] != "retained_archives_real_loader_v1"
            or probe["binary_sha256"] != hashlib.sha256(binary.read_bytes()).hexdigest()
            or probe["evidence_sha256"] != evidence_sha
        ):
            return ["go: reader behavioural receipt identity differs from installed binary/evidence"]
        rows = probe["results"]
        if not isinstance(rows, list) or len(rows) != len(archives):
            return ["go: reader behavioural receipt is incomplete"]
        for row, archive in zip(rows, archives, strict=True):
            if any(row.get(key) != archive[key] for key in ("compiler", "export_data_version", "archive_sha256")):
                return ["go: reader behavioural receipt archive identity differs"]
            if not _go_reader_stats_pass(row["load"], negative=False) or (
                row["negative_control"]["export_data_version"] != 1000
                or not _go_reader_stats_pass(row["negative_control"], negative=True)
            ):
                return [f"go: reader behavioural probe failed: {archive['compiler']}"]
    except (OSError, ValueError, KeyError, TypeError, AttributeError) as exc:
        return [f"go: missing or malformed reader behavioural receipt: {exc}"]
    return []


def _probe_go_reader(binary: Path, env: dict[str, str]) -> dict:
    """Exercise the production loader on all retained V4/V5 compiler archives.

    The package driver supplies an ExportFile, never a source fallback. A
    per-archive version-1000 arm must produce import/type failures, proving the
    real loader consumed the retained stream. Exit 0 alone proves nothing.
    Only the native output executes here. Cross outputs retain build hashes;
    installing different bytes requires their own native behavioural receipt.
    """
    evidence_sha, archives = _go_reader_archives(REPO_ROOT)
    before = hashlib.sha256(binary.read_bytes()).hexdigest()
    rows = []
    with tempfile.TemporaryDirectory(prefix="mg-go-reader-") as temporary:
        work = Path(temporary)
        driver = work / "driver"
        driver.write_text(
            f"#!{sys.executable}\nimport os, pathlib, sys\nsys.stdin.read()\n"
            'sys.stdout.write(pathlib.Path(os.environ["MG_GO_READER_RESPONSE"]).read_text())\n'
        )
        driver.chmod(0o755)
        for archive in archives:
            compiler = archive["compiler"]
            fixture = work / compiler
            fixture.mkdir()
            retained = fixture / "dep.a"
            retained.write_bytes(archive["archive"])
            # The middle retained archives expose a different package/API.
            middle = compiler in ("1.27.1", "1.27.2")
            dependency = "frontier.test/dep" if middle else "example.com/exportprobe/dep"
            app = "frontier.test/readerprobe"
            (fixture / "go.mod").write_text(f"module {app}\n\ngo 1.27.0\n")
            expression = "func Consume() string { return dep.Label().Label }" if middle else "func Consume(v dep.Label) dep.Label { return dep.Value(v) }"
            source = fixture / "app.go"
            source.write_text(f'package readerprobe\nimport "{dependency}"\n{expression}\n')
            response = fixture / "response.json"
            response.write_text(json.dumps({
                "Compiler": "gc", "Arch": env["GOARCH"], "GoVersion": 27, "Roots": [app],
                "Packages": [
                    {"ID": app, "Name": "readerprobe", "PkgPath": app,
                     "GoFiles": [str(source)], "CompiledGoFiles": [str(source)],
                     "Imports": {dependency: dependency},
                     "Module": {"Path": app, "Dir": str(fixture), "GoVersion": "1.27.0"}},
                    {"ID": dependency, "Name": "dep", "PkgPath": dependency,
                     "ExportFile": str(retained), "Imports": {}},
                ],
            }))
            row = {key: archive[key] for key in ("compiler", "export_data_version", "archive_sha256")}
            for negative in (False, True):
                if negative:
                    corrupted = bytearray(archive["archive"])
                    offset = corrupted.index(b"\n$$B\nu") + 6
                    corrupted[offset:offset + 4] = (1000).to_bytes(4, "little")
                    retained.write_bytes(corrupted)
                result = subprocess.run(
                    (str(binary), "--strict-module-load", "--max-analysis-time-ms=60000", str(fixture)),
                    env=env | {"GOPACKAGESDRIVER": str(driver), "MG_GO_READER_RESPONSE": str(response)},
                    cwd=fixture, capture_output=True, text=True, check=False, timeout=120,
                )
                try:
                    stats = json.loads(result.stdout)["stats"]
                    measured = {"exit": result.returncode, "stats": {
                        key: stats[key] for key in ("analysis_status", "packages_loaded", "type_check_errors", "production_analysis_failure_count")
                    }}
                    if not _go_reader_stats_pass(measured, negative=negative):
                        raise ValueError(f"unsuccessful loader stats: {measured}")
                except (ValueError, KeyError, TypeError) as exc:
                    raise RuntimeError(f"go_ssa: reader behavioural probe failed: {compiler}, negative={negative}: {exc}; stderr={result.stderr[-2000:]}") from exc
                if negative:
                    measured["export_data_version"] = 1000
                row["negative_control" if negative else "load"] = measured
            rows.append(row)
    if hashlib.sha256(binary.read_bytes()).hexdigest() != before:
        raise RuntimeError("go_ssa: binary changed during reader behavioural probe")
    return {"schema_version": 1, "protocol": "retained_archives_real_loader_v1",
            "binary_sha256": before, "evidence_sha256": evidence_sha, "results": rows}


def go_factory_provenance_problems(root: Path, expected: dict) -> list[str]:
    """Portable admission: local builder paths need not exist on the verifier."""
    try:
        spec = HELPERS["go_ssa"]
        receipt = json.loads((root / str(spec.receipt_path)).read_text())
        boundary = receipt["go_build_provenance"]["build_input_boundary"]
        if not isinstance(boundary, dict):
            return ["go: malformed controlled build boundary"]
        if receipt["schema_version"] != _GO_SSA_SCHEMA_VERSION or boundary["policy"] != _go_boundary_policy(root):
            return ["go: controlled build policy differs; rebuild and record"]
        problems = _go_reader_probe_problems(root, root / spec.binaries[0], receipt["go_build_provenance"].get("reader_probe", {}))
        if problems:
            return problems
        if {key: boundary[key] for key in ("policy", "goroot", "host_target", "module_binding")} != expected:
            return ["go: controlled build boundary differs from declaration"]
        problems = _go_module_binding_problems(root, boundary["module_binding"])
        if problems:
            return problems
        discarded = boundary["discarded_transport_environment"]
        if not isinstance(discarded, dict) or any(
            key not in _GO_TRANSPORT_ENV - _GO_LOCATION_ENV - {"GO_BIN"} or not isinstance(value, str)
            for key, value in discarded.items()
        ):
            return ["go: invalid discarded transport environment"]
        if not re.fullmatch(r"[0-9a-f]{64}", boundary["goroot"]["sha256"]):
            return ["go: invalid controlled GOROOT identity"]
        envs = boundary["environments"]
        if not isinstance(envs, dict):
            return ["go: malformed controlled build environments"]
        if set(envs) != set(spec.binaries):
            return ["go: controlled build environments are incomplete"]
        for relative, env in envs.items():
            if not isinstance(env, dict):
                return ["go: malformed controlled build environment"]
            if any(not isinstance(key, str) or not isinstance(value, str) for key, value in env.items()):
                return ["go: controlled build environment must contain strings"]
            if set(env) - (set(_GO_FIXED_ENV) | _GO_LOCATION_ENV | {"HOME", "TMPDIR", "TMP", "TEMP", "PATH", "GO_BIN", "GOROOT", "GOOS", "GOARCH"}):
                return ["go: unexpected controlled build environment input"]
            if any(env.get(key) != value for key, value in _GO_FIXED_ENV.items()):
                return ["go: controlled build environment differs from recipe"]
            if not Path(env.get("GOMODCACHE", "")).is_absolute() or not env["GOMODCACHE"].endswith("/modules"):
                return ["go: missing private module cache environment"]
            if not Path(env["GO_BIN"]).is_absolute() or str(Path(env["GO_BIN"]).parent.parent) != env["GOROOT"]:
                return ["go: controlled GOROOT does not belong to selected executable"]
            if env.get("PATH") != f"{Path(env['GO_BIN']).parent}:/usr/bin:/bin:/usr/sbin:/sbin":
                return ["go: controlled executable search path differs"]
            if relative.endswith("linux-amd64") and (env["GOOS"], env["GOARCH"]) != ("linux", "amd64"):
                return ["go: controlled cross-build target differs"]
            if not relative.endswith("linux-amd64") and [env["GOOS"], env["GOARCH"]] != boundary["host_target"]:
                return ["go: controlled host-build target differs"]
            if hashlib.sha256((root / relative).read_bytes()).hexdigest() != receipt["binaries"][relative]:
                return ["go: binary was built outside the receipted controlled build"]
            metadata = receipt["go_build_provenance"]["outputs"][relative]
            if not isinstance(metadata, dict):
                return ["go: malformed controlled build metadata"]
            if metadata["go_version"] != boundary["goroot"]["version"] or any(metadata.get(key) != env[key] for key in ("GOOS", "GOARCH", "CGO_ENABLED")):
                return ["go: binary metadata differs from controlled build environment"]
            modules = {row["path"]: row["version"] for row in boundary["module_binding"]["modules"]}
            dependencies = metadata.get("dependencies")
            if not isinstance(dependencies, dict) or not dependencies or any(modules.get(path) != version for path, version in dependencies.items()):
                return ["go: compiled dependencies missing from module content binding"]
        if len({env["GOMODCACHE"] for env in envs.values()}) != 1:
            return ["go: compiles did not share one private module snapshot"]
    except (OSError, ValueError, KeyError, TypeError) as exc:
        return [f"go: missing or malformed controlled build provenance: {exc}"]
    return []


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
        source_roots=("metricguard/scanners/deep_scan/csharp",
                      "scripts/factory/helper_build_identity.py"),
        source_suffixes=(".cs", ".csproj", "packages.lock.json"),
        exclude_segments=("bin", "obj"),
        tracked=False,
        schema_version=5,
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
    paths = {REPO_ROOT / rel for rel in spec.binaries if (REPO_ROOT / rel).is_file()}
    if spec.name == "cs_ssa":
        # The bridge accepts local outputs for any framework/host RID, and an
        # explicit override can select the apphost even when canonical exists.
        # Inventory the complete installed output tree, not just entry points:
        # Roslyn loads BuildHost assemblies/config and managed/native dependencies
        # from here. Reuse this exact output manifest for capability binding.
        release = (REPO_ROOT / spec.binaries[0]).parent / "bin/Release"
        paths.update(release / relative for relative in _cs_runtime_manifest(release))
    return sorted(paths)


def _identical_output_problems(spec: HelperSpec, binaries: list[Path]) -> list[str]:
    """Copies of one build product that do not carry the same bytes."""
    digests = {
        str(path.relative_to(REPO_ROOT)): hashlib.sha256(path.read_bytes()).hexdigest()
        for path in binaries
        if (str(path.relative_to(REPO_ROOT)) in spec.identical_outputs
            or (spec.name == "cs_ssa" and path.parent.name == "publish"
                and path.name == "mg-cs-ssa"))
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


def record(
    spec: HelperSpec, *, go_boundary: dict | None = None,
    go_reader_probe: dict | None = None, cs_capability: object = None,
) -> Path:
    """Write the build-identity receipt immediately after a successful build."""
    if spec.receipt_path is None:
        raise ValueError(f"{spec.name} has no receipt path")
    if spec.name == "go_ssa" and go_boundary is None:
        raise RuntimeError("go_ssa: only a controlled build can record Go provenance")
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
    cs_provenance = None
    if spec.name == "cs_ssa":
        cs_provenance = _cs_build_provenance(spec, binaries, aggregate)
        if any(cs_provenance.get(key) != value
               for key, value in _cs_source_revision(spec).items()):
            raise RuntimeError("cs_ssa: embedded Git identity differs from the build source")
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
        problems = _go_reader_probe_problems(REPO_ROOT, REPO_ROOT / spec.binaries[0], go_reader_probe or {})
        if problems:
            raise RuntimeError("; ".join(problems))
        receipt["go_build_provenance"] = _go_build_provenance(spec, binaries)
        receipt["go_build_provenance"]["build_input_boundary"] = go_boundary
        receipt["go_build_provenance"]["reader_probe"] = go_reader_probe
    if cs_provenance is not None:
        # The C# output manifest carries loader-relevant filesystem identity as
        # well as bytes. Other helpers retain their existing hash-only format.
        receipt["binaries"] = {
            str(path.relative_to(REPO_ROOT)): _cs_runtime_file_identity(path)
            for path in binaries
        }
        receipt["cs_build_provenance"] = cs_provenance
        sdk_identity = _cs_toolchain()[2]
        receipt["cs_build_inputs"] = _cs_build_inputs(spec, aggregate, sdk_identity)
        # A manual record may preserve a prior successful probe for these exact
        # bytes. It cannot mint capability from static metadata or output hashes.
        if cs_capability is None:
            try:
                previous = json.loads((REPO_ROOT / spec.receipt_path).read_text())
                cs_capability = previous.get("cs_capability")
            except (OSError, ValueError, AttributeError) as exc:
                raise RuntimeError(f"cs_ssa: missing or malformed capability receipt: {exc}") from exc
        capability_problems = _cs_capability_problems(spec, sdk_identity, cs_capability)
        if capability_problems:
            raise RuntimeError("; ".join(capability_problems))
        receipt["cs_capability"] = cs_capability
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
    if spec.name == "cs_ssa":
        try:
            provenance = _cs_build_provenance(spec, binaries, aggregate)
        except RuntimeError as exc:
            problems.append(str(exc))
        else:
            if receipt.get("cs_build_provenance") != provenance:
                problems.append("cs_ssa: embedded assembly identity differs from receipt")
            if receipt.get("cs_build_inputs") != _cs_build_inputs(spec, aggregate, _cs_toolchain()[2]):
                problems.append("cs_ssa: build-input manifest differs from current inputs")
        problems.extend(_cs_capability_problems(spec, _cs_toolchain()[2], receipt.get("cs_capability")))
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
    known_binaries = set(spec.binaries) | {
        str(path.relative_to(REPO_ROOT)) for path in binaries
    }
    if set(recorded_binaries) - known_binaries:
        problems.append(f"{spec.name}: receipt contains unknown binary outputs")
    for path in binaries:
        rel = str(path.relative_to(REPO_ROOT))
        if rel not in recorded_binaries:
            problems.append(
                f"{spec.name}: receipt does not attest required output {rel}"
            )
            continue
        if spec.name == "cs_ssa":
            if _cs_runtime_file_identity(path) != recorded_binaries[rel]:
                problems.append(f"cs_ssa: {rel} sha256, file type or permissions differ from receipt")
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
        boundary = provenance.get("build_input_boundary")
        if not isinstance(boundary, dict):
            return problems + ["go_ssa: receipt lacks controlled build provenance"]
        expected = {key: boundary.get(key) for key in ("policy", "goroot", "host_target", "module_binding")}
        problems.extend(go_factory_provenance_problems(REPO_ROOT, expected))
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


def _cs_assembly_metadata(data: bytes) -> dict[str, str]:
    """Read AssemblyMetadata attributes from ECMA-335 tables, without executing code.

    Only assembly-level attributes whose constructor resolves to the framework's
    AssemblyMetadataAttribute count. A matching string in an unused blob, method
    body or appended trailer is not an attestation.
    """
    def number(offset: int, size: int) -> int:
        if offset < 0 or offset + size > len(data):
            raise ValueError("truncated assembly metadata")
        return int.from_bytes(data[offset:offset + size], "little")

    pe = number(0x3c, 4)
    if data[:2] != b"MZ" or data[pe:pe + 4] != b"PE\0\0":
        raise ValueError("not a managed PE assembly")
    optional = pe + 24
    magic = number(optional, 2)
    if magic not in (0x10b, 0x20b):
        raise ValueError("unknown PE optional header")
    sections = optional + number(pe + 20, 2)

    def rva(address: int) -> int:
        for index in range(number(pe + 6, 2)):
            section = sections + index * 40
            start = number(section + 12, 4)
            size = number(section + 16, 4)
            if start <= address < start + size:
                return number(section + 20, 4) + address - start
        raise ValueError("metadata RVA outside PE sections")

    cli = rva(number(optional + (96 if magic == 0x10b else 112) + 14 * 8, 4))
    metadata = rva(number(cli + 8, 4))
    if data[metadata:metadata + 4] != b"BSJB":
        raise ValueError("missing CLR metadata signature")
    cursor = metadata + 16 + ((number(metadata + 12, 4) + 3) & ~3)
    stream_count = number(cursor + 2, 2)
    cursor += 4
    streams: dict[str, int] = {}
    for _ in range(stream_count):
        offset = number(cursor, 4)
        end = data.index(b"\0", cursor + 8, cursor + 40)
        streams[data[cursor + 8:end].decode("ascii")] = metadata + offset
        cursor = (end + 4) & ~3
    strings, blobs = streams["#Strings"], streams["#Blob"]
    tables = streams.get("#~", streams.get("#-"))
    if tables is None:
        raise ValueError("missing CLR tables")
    heaps = number(tables + 6, 1)
    string_size, guid_size, blob_size = (4 if heaps & mask else 2 for mask in (1, 2, 4))
    valid = number(tables + 8, 8)
    cursor = tables + 24
    rows = [0] * 64
    for table in range(64):
        if valid & (1 << table):
            rows[table] = number(cursor, 4)
            cursor += 4

    def index_size(table: int) -> int:
        return 4 if rows[table] >= 65536 else 2

    def coded(bits: int, *targets: int) -> int:
        return 4 if max(rows[t] for t in targets) >= (1 << (16 - bits)) else 2

    resolution = coded(2, 0, 26, 35, 1)
    type_ref = coded(2, 2, 1, 27)
    member_parent = coded(3, 2, 1, 26, 6, 27)
    attr_parent = coded(5, 6, 4, 1, 2, 8, 9, 10, 0, 14, 23, 20, 17,
                        26, 27, 32, 35, 38, 39, 40, 42, 44, 43)
    attr_type = coded(3, 6, 10)
    sizes = [
        2 + string_size + 3 * guid_size,
        resolution + 2 * string_size,
        4 + 2 * string_size + type_ref + index_size(4) + index_size(6),
        index_size(4), 2 + string_size + blob_size, index_size(6),
        8 + string_size + blob_size + index_size(8), index_size(8),
        4 + string_size, index_size(2) + type_ref,
        member_parent + string_size + blob_size,
        2 + coded(2, 4, 8, 23) + blob_size,
        attr_parent + attr_type + blob_size,
    ]
    starts = []
    for table, size in enumerate(sizes):
        starts.append(cursor)
        cursor += rows[table] * size
    if cursor > len(data):
        raise ValueError("CLR tables exceed assembly")

    def row(table: int, index: int) -> int:
        if not 1 <= index <= rows[table]:
            raise ValueError("invalid CLR row index")
        return starts[table] + (index - 1) * sizes[table]

    def string(index: int) -> str:
        start = strings + index
        return data[start:data.index(b"\0", start)].decode("utf-8")

    def compressed(offset: int) -> tuple[int, int]:
        first = number(offset, 1)
        size = 1 if first < 0x80 else 2 if first < 0xc0 else 4
        if first >= 0xe0:
            raise ValueError("invalid CLR compressed integer")
        value = int.from_bytes(data[offset:offset + size], "big")
        return value & ((1 << (7 * size if size < 4 else 29)) - 1), offset + size

    result: dict[str, str] = {}
    for index in range(1, rows[12] + 1):
        attribute = row(12, index)
        if number(attribute, attr_parent) != (1 << 5) | 14:  # Assembly row 1
            continue
        constructor = number(attribute + attr_parent, attr_type)
        if constructor & 7 != 3:  # MemberRef
            continue
        member = row(10, constructor >> 3)
        parent = number(member, member_parent)
        if parent & 7 != 1 or string(number(member + member_parent, string_size)) != ".ctor":
            continue
        owner = row(1, parent >> 3)
        if (string(number(owner + resolution, string_size)) != "AssemblyMetadataAttribute"
                or string(number(owner + resolution + string_size, string_size))
                != "System.Reflection"):
            continue
        blob = blobs + number(attribute + attr_parent + attr_type, blob_size)
        length, payload = compressed(blob)
        end = payload + length
        if data[payload:payload + 2] != b"\x01\x00":
            raise ValueError("invalid custom attribute prolog")
        key_size, key_start = compressed(payload + 2)
        key = data[key_start:key_start + key_size].decode("utf-8")
        value_size, value_start = compressed(key_start + key_size)
        value = data[value_start:value_start + value_size].decode("utf-8")
        if value_start + value_size + 2 != end or number(end - 2, 2) != 0:
            raise ValueError("invalid AssemblyMetadata attribute payload")
        if key.startswith("MetricGuard."):
            if key in result:
                raise ValueError(f"duplicate assembly metadata {key}")
            result[key] = value
    return result


def _cs_bundle_assembly(path: Path) -> bytes:
    """Extract the managed entry assembly from a .NET single-file bundle."""
    data = path.read_bytes()
    signature = bytes.fromhex("8b1202b96a612038727b930214d7a03213f5b9e6efae3318ee3b2dce24b36aae")
    marker = data.index(signature)
    header = struct.unpack_from("<q", data, marker - 8)[0]
    major, _minor, count = struct.unpack_from("<IIi", data, header)
    if major not in (2, 6) or count < 1 or count > 100000:
        raise ValueError("unsupported .NET bundle header")
    cursor = header + 12

    def text() -> str:
        nonlocal cursor
        length = 0
        for shift in range(0, 35, 7):
            value = data[cursor]
            cursor += 1
            length |= (value & 127) << shift
            if value < 128:
                break
        else:
            raise ValueError("invalid bundle string")
        value_text = data[cursor:cursor + length].decode("utf-8")
        cursor += length
        return value_text

    text()  # deterministic bundle ID
    cursor += 40  # deps/runtimeconfig locations and flags (bundle v2+)
    assemblies = []
    for _ in range(count):
        offset, size = struct.unpack_from("<qq", data, cursor)
        cursor += 16
        compressed_size = struct.unpack_from("<q", data, cursor)[0] if major >= 6 else 0
        cursor += 8 if major >= 6 else 0
        kind = data[cursor]
        cursor += 1
        name = text()
        if name != "mg-cs-ssa.dll":
            continue
        stored_size = compressed_size or size
        if kind != 1 or offset < 0 or size <= 0 or stored_size <= 0 or offset + stored_size > len(data):
            raise ValueError("invalid bundled entry assembly")
        payload = data[offset:offset + stored_size]
        assembly = zlib.decompress(payload, -15) if compressed_size else payload
        if len(assembly) != size:
            raise ValueError("bundled assembly size mismatch")
        assemblies.append(assembly)
    if len(assemblies) != 1:
        raise ValueError("bundle must contain exactly one mg-cs-ssa.dll")
    return assemblies[0]


_CS_POLICY = {
    "version": 2,
    "environment": "empty parent; fixed private HOME/TMP/NuGet/dotnet; no inherited properties",
    "packages": "lock hashes; private archive copies; SDK NuGet content hash; fresh extraction",
    "sdk": "verified private copy; absolute dotnet exec MSBuild.dll; selected SDK, host, shared runtimes and packs",
    "framework": "selected SDK major; host RID; self-contained; no ReadyToRun",
    "imports": "SDK-only project shape; no directory/user/wildcard/workload imports; no auto response files",
    "compiler": "selected SDK Roslyn; no external compiler environment/response/editor configs",
    "storage": "content-identical private files may share an inode; no links into shared caches",
    "sdk_image_exclusions": ["FSharp", "DotnetTools"],
    "restore": "locked restore first; retire verified archive cache; compile without restore",
    "package_logic": "only reviewed id/version/contentHash tuples may carry build logic or analyzers/generators",
    "capability": "installed apphost SDK11 solution load and schema 5; malformed-project negative control",
    "threat_model": "accidental_and_environmental_drift; excludes same-user mid-build edit/restore",
}

# The factory recipe, rather than an arbitrary newly locked graph, authorizes
# executable package inputs. Each tuple's role is reviewed below; changing a
# version/hash or admitting another task/generator requires a recipe review.
_CS_REVIEWED_PACKAGE_LOGIC: dict[str, dict[str, str]] = {
    "microsoft.build.locator/1.7.8": {
        "content_hash": "sPy10x527Ph16S2u0yGME4S6ohBKJ69WfjeGG/bvELYeZVmJdKjxgnlL8cJJJLGV/cZIRqSfB12UDB8ICakOog==",
        "reviewed_logic": "Binding-redirect props and EnsureMSBuildAssembliesNotCopied after Build; requires runtime-excluded Microsoft.Build references.",
    },
    "microsoft.codeanalysis.analyzers/3.11.0": {
        "content_hash": "v/EW3UE8/lbEYHoC2Qq7AR/DnmvpgdtAMndfQNmpuIMx/Mto8L5JnuCfdBYtgvalQOtfNCnxFejxuRrryvUTsg==",
        "reviewed_logic": "Roslyn analyzers, RS warning props, pre-CoreCompile globalconfig selection, compiler-visible properties and resx AdditionalFiles.",
    },
    "microsoft.extensions.dependencyinjection/8.0.0": {
        "content_hash": "V8S3bsm50ig6JSyrbcJJ8bW2b9QLGouz+G1miK3UTaOWmMtFwNNNzUf4AleyDWUmTrWMLNnFSLEQtxmxgNQnNQ==",
        "reviewed_logic": "Compatibility-warning targets for older frameworks; net6.0/net8.0 _._ groups select no target for net11.0.",
    },
    "microsoft.extensions.logging/8.0.0": {
        "content_hash": "tvRkov9tAJ3xP51LCv3FJ2zINmv1P8Hi8lhhtcKGqM+ImiTCC84uOPEI4z8Cdq2C3o9e+Aa0Gw0rmrsJD77W+w==",
        "reviewed_logic": "Compatibility-warning targets for older frameworks; net6.0/net8.0 _._ groups select no target for net11.0.",
    },
    "microsoft.net.illink.tasks/11.0.0-rc.3.26522.148": {
        "content_hash": "SWnTMx96mhBr9LCOySJg1ETlEFFHVsPGdVT02JnYhtqk1+Vke1J7RU3VkKwEiErBr4FJ42Uu4k7GdOtkRuvs/Q==",
        "reviewed_logic": "Trim/link tasks and Roslyn trim analyzers; ILLink is disabled by PublishTrimmed=false. Task assembly and analyzer props are archive-bound.",
    },
    "microsoft.netframework.referenceassemblies.net48/1.0.3": {
        "content_hash": "zMk4D+9zyiEWByyQ7oPImPN/Jhpj166Ky0Nlla4eXlNL8hI/BtSJsgR8Inldd4NNpIAH3oh8yym0W2DrhXdSLQ==",
        "reviewed_logic": "net48 reference-path/NoStdLib targets (excluded from imports); copies archive-bound v4.8 reference assemblies as bundle content.",
    },
    "system.codedom/9.0.0": {
        "content_hash": "oTE5IfuMoET8yaZP/vdvy9xO47guAv/rOhe4DODuFBN3ySprcQOlXqO3j+e/H/YpKKR5sglrxRaZ2HYOhNJrqA==",
        "reviewed_logic": "Compatibility-warning targets for older frameworks; net6.0/net8.0 _._ groups select no target for net11.0.",
    },
    "system.composition.attributedmodel/8.0.0": {
        "content_hash": "NyElSuvmBMYdn2iPG0n29i7Igu0bq99izOP3MAtEwskY3OP9jqsavvVmPn9lesVaj/KT/o/QkNjA43dOJTsDQw==",
        "reviewed_logic": "Compatibility-warning targets for older frameworks; net6.0/net8.0 _._ groups select no target for net11.0.",
    },
    "system.composition.convention/8.0.0": {
        "content_hash": "UuVkc1B3vQU/LzEbWLMZ1aYVssv4rpShzf8wPEyrUqoGNqdYKREmB8bXR73heOMKkwS6ZnPz3PjGODT2MenukQ==",
        "reviewed_logic": "Compatibility-warning targets for older frameworks; net6.0/net8.0 _._ groups select no target for net11.0.",
    },
    "system.composition.hosting/8.0.0": {
        "content_hash": "qwbONqoxlazxcbiohvb3t1JWZgKIKcRdXS5uEeLbo5wtuBupIbAvdC3PYTAeBCZrZeERvrtAbhYHuuS43Zr1bQ==",
        "reviewed_logic": "Compatibility-warning targets for older frameworks; net6.0/net8.0 _._ groups select no target for net11.0.",
    },
    "system.composition.runtime/8.0.0": {
        "content_hash": "G+kRyB5/6+3ucRRQz+DF4uSHGqpkK8Q4ilVdbt4zvxpmvLVZNmSkyFAQpJLcbOyVF85aomJx0m+TGMDVlwx7ZQ==",
        "reviewed_logic": "Compatibility-warning targets for older frameworks; net6.0/net8.0 _._ groups select no target for net11.0.",
    },
    "system.composition.typedparts/8.0.0": {
        "content_hash": "DsSklhuA+Dsgo3ZZrar8hjBFvq1wa1grrkNCTt+6SoX3vq0Vy+HXJnVXrU/nNH1BjlGH684A7h4hJQHZd/u5mA==",
        "reviewed_logic": "Compatibility-warning targets for older frameworks; net6.0/net8.0 _._ groups select no target for net11.0.",
    },
    "system.composition/8.0.0": {
        "content_hash": "E9oO9olNNxA39J8CxQwf7ceIPm+j/B/PhYpyK9M4LhN/OLLRw6u5fNInkhVqaWueMB9iXxYqnwqwgz+W91loIA==",
        "reviewed_logic": "Compatibility-warning targets for older frameworks; net6.0/net8.0 _._ groups select no target for net11.0.",
    },
    "system.configuration.configurationmanager/9.0.0": {
        "content_hash": "PdkuMrwDhXoKFo/JxISIi9E8L+QGn9Iquj2OKDWHB6Y/HnUOuBouF7uS3R4Hw3FoNmwwMo6hWgazQdyHIIs27A==",
        "reviewed_logic": "Compatibility-warning targets for older frameworks; net6.0/net8.0 _._ groups select no target for net11.0.",
    },
    "system.diagnostics.eventlog/9.0.0": {
        "content_hash": "qd01+AqPhbAG14KtdtIqFk+cxHQFZ/oqRSCoxU1F+Q6Kv0cl726sl7RzU9yLFGd4BUOKdN4XojXF0pQf/R6YeA==",
        "reviewed_logic": "Compatibility-warning targets for older frameworks; net6.0/net8.0 _._ groups select no target for net11.0.",
    },
    "system.formats.nrbf/9.0.0": {
        "content_hash": "F/6tNE+ckmdFeSQAyQo26bQOqfPFKEfZcuqnp4kBE6/7jP26diP+QTHCJJ6vpEfaY6bLy+hBLiIQUSxSmNwLkA==",
        "reviewed_logic": "Compatibility-warning targets for older frameworks; net6.0/net8.0 _._ groups select no target for net11.0.",
    },
    "system.reflection.metadataloadcontext/9.0.0": {
        "content_hash": "nGdCUVhEQ9/CWYqgaibYEDwIJjokgIinQhCnpmtZfSXdMS6ysLZ8p9xvcJ8VPx6Xpv5OsLIUrho4B9FN+VV/tw==",
        "reviewed_logic": "Compatibility-warning targets for older frameworks; net6.0/net8.0 _._ groups select no target for net11.0.",
    },
    "system.resources.extensions/9.0.0": {
        "content_hash": "tvhuT1D2OwPROdL1kRWtaTJliQo0WdyhvwDpd8RM997G7m3Hya5nhbYhNTS75x6Vu+ypSOgL5qxDCn8IROtCxw==",
        "reviewed_logic": "Compatibility-warning targets for older frameworks; net6.0/net8.0 _._ groups select no target for net11.0.",
    },
    "system.security.cryptography.pkcs/10.0.13": {
        "content_hash": "a+EovgC1fBnwdlQ6cn3j4JFBfKqiFaFvoAhjisOoSvazLAcIznaBzPQP0oYnvccmeXfqUH1KebVZOxSeH6rMaw==",
        "reviewed_logic": "Compatibility-warning targets for older frameworks; net6.0/net8.0 _._ groups select no target for net11.0.",
    },
    "system.security.cryptography.protecteddata/9.0.6": {
        "content_hash": "yErfw/3pZkJE/VKza/Cm5idTpIKOy/vsmVi59Ta5SruPVtubzxb8CtnE8tyUpzs5pr0Y28GUFfSVzAhCLN3F/Q==",
        "reviewed_logic": "Compatibility-warning targets for older frameworks; net6.0/net8.0 _._ groups select no target for net11.0.",
    },
    "system.security.cryptography.xml/10.0.13": {
        "content_hash": "v6/GHhLaHkuN/ISgbKzBeyC7TP7S6Qm/dVyKA+p0ay9nlJyLif+spozjAGclY/FRIv2TC+KNQCo7dSNmupvWtQ==",
        "reviewed_logic": "Compatibility-warning targets for older frameworks; net6.0/net8.0 _._ groups select no target for net11.0.",
    },
    "system.security.permissions/8.0.0": {
        "content_hash": "v/BBylw7XevuAsHXoX9dDUUfmBIcUf7Lkz8K3ZXIKz3YRKpw8YftpSir4n4e/jDTKFoaK37AsC3xnk+GNFI1Ow==",
        "reviewed_logic": "Compatibility-warning targets for older frameworks; net6.0/net8.0 _._ groups select no target for net11.0.",
    },
}


def _cs_package_logic_problems(key: str, content_hash: str, package: zipfile.ZipFile) -> list[str]:
    executable = [member.filename for member in package.infolist()
                  if not member.is_dir() and (
                      next(iter(Path(member.filename.lower()).parts), "") in (
                          "build", "buildtransitive", "buildmultitargeting", "analyzers",
                          "generators", "sourcegenerators")
                      or member.filename.lower().endswith((".props", ".targets", ".tasks")))]
    reviewed = _CS_REVIEWED_PACKAGE_LOGIC.get(key)
    if executable and (reviewed is None or reviewed["content_hash"] != content_hash):
        return [f"cs_ssa: unreviewed package build logic: {key}: {', '.join(executable[:4])}"]
    return []


def _cs_validate_project(path: Path) -> None:
    """The helper recipe supports declarative SDK inputs, not arbitrary tasks.

    MSBuild is programmable: binding a project that invokes an external script
    would not bind that script's inputs. New build logic therefore requires an
    explicit recipe/policy change rather than silently expanding this boundary.
    """
    properties = {
        "OutputType", "MgCsSsaTargetFramework", "TargetFramework", "AssemblyName", "Version",
        "RootNamespace", "RestorePackagesWithLockFile", "Nullable", "ImplicitUsings",
        "PublishSingleFile", "SelfContained", "PublishTrimmed", "PublishReadyToRun",
        "EnableCompressionInSingleFile", "IncludeAllContentForSelfExtract",
    }
    # Explicit compiler/plugin item wiring could turn a passive lib asset into
    # an unreviewed analyzer. Only the current recipe's package declarations
    # and bundled reference content are supported; SDK source globs remain.
    items = {"PackageReference", "None"}
    try:
        # The project policy accepts UTF-8 XML without DTDs or entities.
        # Reject declarations before feeding the parser, including internal
        # entity expansion; no third-party parser is needed by the factory.
        text = path.read_text(encoding="utf-8-sig")
        if "<!DOCTYPE" in text or "<!ENTITY" in text:
            raise ValueError("XML declarations are outside the recipe")
        tree = ET.TreeBuilder()
        parser = expat.ParserCreate()
        parser.StartElementHandler = tree.start
        parser.EndElementHandler = tree.end
        parser.CharacterDataHandler = tree.data
        def refuse_declaration(*_args: object) -> None:
            raise ValueError("XML declarations are outside the recipe")
        parser.StartDoctypeDeclHandler = refuse_declaration
        parser.EntityDeclHandler = refuse_declaration
        parser.ExternalEntityRefHandler = refuse_declaration
        parser.Parse(text, True)
        project = tree.close()
        if project.tag != "Project" or project.attrib != {"Sdk": "Microsoft.NET.Sdk"}:
            raise ValueError("requires the bound Microsoft.NET.Sdk")
        for element in project.iter():
            if any("$([" in value for value in (*element.attrib.values(), element.text or "")):
                raise ValueError("MSBuild property functions are outside the recipe")
        for group in project:
            if group.attrib or group.tag not in ("PropertyGroup", "ItemGroup"):
                raise ValueError(f"unsupported build logic {group.tag}")
            for element in group:
                if group.tag == "PropertyGroup":
                    if element.tag not in properties or list(element):
                        raise ValueError(f"unsupported property {element.tag}")
                    condition = element.attrib.get("Condition", "")
                    if element.attrib and (element.tag != "MgCsSsaTargetFramework"
                                           or element.attrib.keys() != {"Condition"}
                                           or condition != "'$(MgCsSsaTargetFramework)' == ''"):
                        raise ValueError(f"unsupported property condition {element.tag}")
                    if ("$(" in (element.text or "")
                            and (element.tag != "TargetFramework"
                                 or element.text != "$(MgCsSsaTargetFramework)")):
                        raise ValueError(f"nonliteral property {element.tag}")
                elif element.tag not in items:
                    raise ValueError(f"unsupported input item {element.tag}")
    except (OSError, ET.ParseError, expat.ExpatError, ValueError) as exc:
        raise RuntimeError(f"cs_ssa: project input policy refuses {path}: {exc}") from exc


def _cs_json_digest(value: object) -> str:
    return hashlib.sha256(json.dumps(value, sort_keys=True, separators=(",", ":")).encode()).hexdigest()


def _cs_build_environment(private: Path, dotnet_root: Path) -> dict[str, str]:
    """No inherited MSBuild property, NuGet/SDK override or loader hook.

    SDK input census: Current/Microsoft.Common.props (CustomBefore/After*,
    DirectoryBuild*, user extensions); Microsoft.Common.CurrentVersion.targets
    and Microsoft.CSharp.CurrentVersion.targets (wildcards, custom targets);
    Roslyn/Microsoft.CSharp.Core.targets (CscEnvironment, CompilerResponseFile,
    CscToolPath/Exe); NuGet.targets (RestoreSources/Config/Fallbacks/task paths);
    Microsoft.NET.Sdk.props (workload resolver). Arbitrary environment names
    are MSBuild properties, so a prefix denylist cannot close this boundary.
    """
    return {
        "PATH": "/usr/bin:/bin", "HOME": str(private / "home"),
        "TMPDIR": str(private / "tmp"), "TMP": str(private / "tmp"),
        "TEMP": str(private / "tmp"), "LANG": "C", "LC_ALL": "C", "TZ": "UTC",
        "DOTNET_ROOT": str(dotnet_root), "DOTNET_HOST_PATH": str(dotnet_root / "dotnet"),
        "DOTNET_CLI_HOME": str(private / "home"), "DOTNET_CLI_TELEMETRY_OPTOUT": "1",
        "DOTNET_SKIP_FIRST_TIME_EXPERIENCE": "1", "DOTNET_GENERATE_ASPNET_CERTIFICATE": "false",
        "DOTNET_MULTILEVEL_LOOKUP": "0", "DOTNET_CLI_USE_MSBUILD_SERVER": "0",
        "MSBUILDDISABLENODEREUSE": "1", "MSBuildEnableWorkloadResolver": "false",
        "NUGET_PACKAGES": str(private / "packages"),
        "NUGET_HTTP_CACHE_PATH": str(private / "http-cache"),
        "NUGET_PLUGINS_CACHE_PATH": str(private / "plugins-cache"),
        "NUGET_SCRATCH": str(private / "nuget-scratch"),
    }


def _cs_package_tree(root: Path) -> dict[str, str]:
    return {str(p.relative_to(root)): hashlib.sha256(p.read_bytes()).hexdigest()
            for p in sorted(root.rglob("*")) if p.is_file()}


def _cs_runtime_file_identity(path: Path) -> dict[str, object]:
    """A regular file at its loader path; hard links preserve that contract."""
    mode = path.lstat().st_mode
    if stat.S_ISLNK(mode):
        raise OSError(f"cs_ssa: linked runtime output file is not attested: {path}")
    if not stat.S_ISREG(mode):
        raise OSError(f"cs_ssa: non-regular runtime output is not attested: {path}")
    data = path.read_bytes()
    # Include runtime companions such as createdump, not just the apphost and
    # single-file bundle. Mach-O MH_EXECUTE and ELF executable/PIE entry points
    # need execution permission; native shared libraries and managed BuildHost
    # DLL/EXE assemblies do not. Names also cover text stand-ins in recipe tests.
    native = path.name in ("mg-cs-ssa", "createdump") or data.startswith(b"#!")
    if data[:4] in (b"\xcf\xfa\xed\xfe", b"\xce\xfa\xed\xfe", b"\xfe\xed\xfa\xcf", b"\xfe\xed\xfa\xce") and len(data) >= 16:
        endian = "little" if data[0] in (0xcf, 0xce) else "big"
        native |= int.from_bytes(data[12:16], endian) == 2
    if data[:4] == b"\x7fELF" and len(data) >= 32:
        endian = "little" if data[5] == 1 else "big"
        kind = int.from_bytes(data[16:18], endian)
        entry = int.from_bytes(data[24:32] if data[4] == 2 else data[24:28], endian)
        native |= kind == 2 or (kind == 3 and entry != 0)
    if native and (not mode & stat.S_IXUSR or not os.access(path, os.X_OK)):
        raise OSError(f"cs_ssa: native runtime entry point is not owner-executable: {path}")
    return {"sha256": hashlib.sha256(data).hexdigest(),
            "type": "regular", "mode": stat.S_IMODE(mode)}


def _cs_runtime_manifest(root: Path) -> dict[str, dict[str, object]]:
    """One relative-path/bytes/type/mode census for receipt and capability."""
    paths = sorted(root.rglob("*"))
    # Refuse every link, including dangling links, before hashing any file.
    # rglob does not traverse directory links, so no external subtree is read.
    if root.is_symlink() or any(path.is_symlink() for path in paths):
        linked = [root] if root.is_symlink() else [path for path in paths if path.is_symlink()]
        entrypoints = ", ".join(str(path) for path in paths if path.name.startswith("mg-cs-ssa"))
        raise OSError(f"cs_ssa: linked runtime output is not attested: {linked}; "
                      f"affected entry points: {entrypoints}")
    return {str(path.relative_to(root)): _cs_runtime_file_identity(path)
            for path in paths if not path.is_dir()}


def _cs_toolchain() -> tuple[Path, Path, dict[str, object]]:
    """Select once, bypass SDK/global.json resolution for every compiler call."""
    executable = shutil.which("dotnet")
    if not executable:
        raise RuntimeError("cs_ssa: selected dotnet host is missing")
    dotnet = Path(executable).resolve()
    if not (dotnet.parent / "sdk").is_dir():
        raise RuntimeError("cs_ssa: selected host has no SDK directory")
    versions = [p for p in (dotnet.parent / "sdk").iterdir()
                if re.fullmatch(r"\d+\.\d+\.\d+(?:-[A-Za-z0-9.-]+)?", p.name)]
    requested = os.environ.get("MG_CS_SDK_VERSION")
    if requested:
        versions = [p for p in versions if p.name == requested]
    if not versions:
        raise RuntimeError("cs_ssa: selected host has no requested SDK")
    sdk = max(versions, key=lambda p: (*map(int, p.name.split("-")[0].split(".")),
                                     "-" not in p.name, p.name))
    files: dict[str, str] = {}
    for root in (sdk, dotnet.parent / "host", dotnet.parent / "shared", dotnet.parent / "packs"):
        if not root.is_dir():
            raise RuntimeError(f"cs_ssa: SDK input directory missing: {root}")
        for relative, digest in _cs_package_tree(root).items():
            files[str(root.relative_to(dotnet.parent) / relative)] = digest
    files["dotnet"] = hashlib.sha256(dotnet.read_bytes()).hexdigest()
    if not (sdk / "MSBuild.dll").is_file() or not (sdk / "Roslyn/bincore/csc.dll").is_file():
        raise RuntimeError("cs_ssa: SDK MSBuild/Roslyn assemblies are missing")
    return dotnet, sdk, {"version": sdk.name, "files": files, "sha256": _cs_json_digest(files)}


def _cs_sdk_image_files(sdk: Path, files: dict[str, str]) -> dict[str, str]:
    # This recipe only builds a declarative C# project through MSBuild/csc;
    # it cannot invoke F# or SDK CLI tools. Missing components fail closed.
    excluded = tuple(f"sdk/{sdk.name}/{component}/" for component in ("FSharp", "DotnetTools"))
    return {relative: digest for relative, digest in files.items()
            if not relative.startswith(excluded)}


def _cs_snapshot_toolchain(private: Path, dotnet: Path, sdk: Path,
                            files: dict[str, str]) -> tuple[Path, Path]:
    """Execute verified copies, never files behind a check-then-compile gap."""
    destination = private / "toolchain"
    copied: dict[tuple[str, int], Path] = {}
    for relative, expected in _cs_sdk_image_files(sdk, files).items():
        target = destination / relative
        target.parent.mkdir(parents=True, exist_ok=True)
        mode = (dotnet.parent / relative).stat().st_mode & 0o555
        prior = copied.get((expected, mode))
        if prior is None:
            shutil.copyfile(dotnet.parent / relative, target)
            if hashlib.sha256(target.read_bytes()).hexdigest() != expected:
                raise RuntimeError(f"cs_ssa: SDK input changed while copying: {relative}")
            copied[expected, mode] = target
        else:
            os.link(prior, target)
        # Preserve executable bits but forbid accidental writes through the
        # private output hardlinks. No link ever points into the host SDK.
        target.chmod(mode)
    return destination / "dotnet", destination / sdk.relative_to(dotnet.parent)


def _cs_locked_packages(path: Path) -> dict[str, str]:
    try:
        lock = json.loads(path.read_text())
        if (type(lock["version"]) is not int or lock["version"] != 1
                or not isinstance(lock["dependencies"], dict)):
            raise ValueError("unsupported lock schema")
        result: dict[str, str] = {}
        groups = [*lock["dependencies"].values(), lock.get("metricguardBuildPackages", {})]
        for group in groups:
            for name, item in group.items():
                if item["type"] not in ("Direct", "Transitive", "Build"):
                    raise ValueError(f"unsupported locked input {name}")
                key = f"{name.lower()}/{item['resolved'].lower()}"
                if (not re.fullmatch(r"[a-z0-9_.-]+/[a-z0-9_.+-]+", key)
                        or any(part in (".", "..") for part in key.split("/"))):
                    raise ValueError(f"invalid package identity {key}")
                content_hash = item["contentHash"]
                if len(base64.b64decode(content_hash, validate=True)) != 64:
                    raise ValueError(f"invalid content hash for {key}")
                if key in result and result[key] != content_hash:
                    raise ValueError(f"conflicting content hash for {key}")
                result[key] = content_hash
        return dict(sorted(result.items()))
    except (OSError, ValueError, KeyError, TypeError) as exc:
        raise RuntimeError(f"cs_ssa: invalid or missing lock file {path}: {exc}") from exc


def _cs_archive_roots() -> list[Path]:
    # These paths are archive sources ONLY. No extracted file, metadata file,
    # fallback property or external feed is admitted to restore/compilation.
    roots = [Path(p).expanduser() for p in os.environ.get("MG_CS_NUGET_ARCHIVES", "").split(os.pathsep) if p]
    if os.environ.get("NUGET_PACKAGES"):
        roots.append(Path(os.environ["NUGET_PACKAGES"]))
    roots.append(Path.home() / ".nuget/packages")
    return roots


_CS_HASH_SOURCE = r'''using System;
using System.IO;
using System.Reflection;
using System.Runtime.Loader;
using System.Security.Cryptography;
using System.Threading;
class PackageHash {
  static int Main(string[] args) { try {
    AssemblyLoadContext.Default.Resolving += (c,n) =>
      c.LoadFromAssemblyPath(Path.Combine(args[0], n.Name + ".dll"));
    var type = Assembly.LoadFrom(Path.Combine(args[0], "NuGet.Packaging.dll"))
      .GetType("NuGet.Packaging.PackageArchiveReader", true);
    var method = type.GetMethod("GetContentHash", new[]{typeof(CancellationToken), typeof(Func<string>)});
    foreach (var path in args[1..]) {
      using var stream = File.OpenRead(path);
      using var reader = (IDisposable)Activator.CreateInstance(type, new object[]{stream});
      Func<string> raw = () => Convert.ToBase64String(SHA512.HashData(File.ReadAllBytes(path)));
      Console.WriteLine(method.Invoke(reader, new object[]{CancellationToken.None, raw}));
    }
    return 0;
  } catch (Exception error) { Console.Error.WriteLine(error); return 1; }
  }
}
'''


def _cs_archive_hashes(dotnet: Path, sdk: Path, private: Path, archives: list[Path]) -> list[str]:
    """NuGet's signed-package content hash is NOT raw archive SHA512."""
    tool = private / "hash-tool"
    tool.mkdir()
    source = tool / "PackageHash.cs"
    source.write_text(_CS_HASH_SOURCE)
    version = json.loads((sdk / "MSBuild.runtimeconfig.json").read_text())["runtimeOptions"]["framework"]["version"]
    major = int(sdk.name.split(".")[0])
    refs = dotnet.parent / "packs/Microsoft.NETCore.App.Ref" / version / f"ref/net{major}.0"
    if not refs.is_dir():
        raise RuntimeError("cs_ssa: selected SDK reference pack is missing")
    response = tool / "csc.rsp"
    response.write_text("\n".join([
        "-nostdlib+", "-target:exe", f'-out:"{tool / "PackageHash.dll"}"',
        *(f'-r:"{p}"' for p in sorted(refs.glob("*.dll"))), f'"{source}"',
    ]))
    env = _cs_build_environment(private, dotnet.parent)
    subprocess.run((str(dotnet), "exec", str(sdk / "Roslyn/bincore/csc.dll"),
                    "-noconfig", "@" + str(response)), env=env, cwd=tool,
                   capture_output=True, text=True, check=True, timeout=60)
    result = subprocess.run((str(dotnet), "exec", "--runtimeconfig", str(sdk / "MSBuild.runtimeconfig.json"),
                             str(tool / "PackageHash.dll"), str(sdk), *map(str, archives)),
                            env=env, cwd=tool, capture_output=True, text=True, check=True, timeout=60)
    hashes = result.stdout.splitlines()
    if len(hashes) != len(archives):
        raise RuntimeError("cs_ssa: SDK NuGet archive hash census incomplete")
    return hashes


def _cs_extract_packages(locked: dict[str, str], roots: list[Path], private: Path,
                         toolchain: tuple[Path, Path] | None = None) -> dict[str, str]:
    """Copy archives first; check the same private bytes that are extracted."""
    feed = private / "feed"
    feed.mkdir(parents=True)
    archives = []
    for key in locked:
        name, version = key.split("/")
        filename = f"{name}.{version}.nupkg"
        candidates = [p for root in roots for p in (root / key / filename, root / filename) if p.is_file()]
        if not candidates:
            raise RuntimeError(f"cs_ssa: locked archive unavailable offline: {key}")
        archive = feed / filename
        shutil.copyfile(candidates[0], archive)
        archives.append(archive)
    hashes = (_cs_archive_hashes(*toolchain, private, archives) if toolchain else
              [base64.b64encode(hashlib.sha512(p.read_bytes()).digest()).decode() for p in archives])
    # Inspect the verified archives before ANY project MSBuild evaluation,
    # including restore (which can itself execute package targets).
    for (key, expected), archive, actual in zip(locked.items(), archives, hashes, strict=True):
        if actual != expected:
            raise RuntimeError(f"cs_ssa: package content hash mismatch: {key}")
        with zipfile.ZipFile(archive) as package:
            problems = _cs_package_logic_problems(key, actual, package)
            if problems:
                raise RuntimeError("; ".join(problems))
    # Some runtime/package assets are byte-identical to the verified SDK.
    # Share only private files, preserving the content boundary and avoiding
    # a second runtime tree on the shared laptop.
    pool = ({digest: toolchain[0].parent / relative
             for relative, digest in _cs_package_tree(toolchain[0].parent).items()}
            if toolchain else {})
    for (key, expected), archive, actual in zip(locked.items(), archives, hashes, strict=True):
        if actual != expected:
            raise RuntimeError(f"cs_ssa: package content hash mismatch: {key}")
        destination = private / "packages" / key
        destination.mkdir(parents=True)
        with zipfile.ZipFile(archive) as package:
            seen = set()
            for member in package.infolist():
                name = member.filename
                if ("\\" in name or name.startswith("/") or ".." in Path(name).parts
                        or name.lower() in seen or (member.external_attr >> 16) & 0o170000 == 0o120000):
                    raise RuntimeError(f"cs_ssa: unsafe package entry in {key}: {name}")
                seen.add(name.lower())
                package.extract(member, destination)
                target = destination / name
                if target.is_file():
                    digest = hashlib.sha256(target.read_bytes()).hexdigest()
                    prior = pool.get(digest)
                    if prior is not None:
                        target.unlink()
                        os.link(prior, target)
                    else:
                        pool[digest] = target
        # A complete private global-packages entry prevents NuGet from
        # preferring any pre-extracted cache. Metadata is authored only AFTER
        # archive verification; the package's own sidecars are never trusted.
        os.link(archive, destination / archive.name)
        (destination / (archive.name + ".sha512")).write_text(actual)
        (destination / ".nupkg.metadata").write_text(json.dumps({"version": 2, "contentHash": actual,
                                                                "source": str(feed)}))
    return _cs_package_tree(private / "packages")


def _cs_build_inputs(spec: HelperSpec, aggregate: str, sdk_identity: dict[str, object]) -> dict[str, object]:
    lock = REPO_ROOT / spec.source_roots[0] / "packages.lock.json"
    packages = _cs_locked_packages(lock)
    return {"source_sha256": aggregate, "packages": packages,
            "reviewed_package_logic": _CS_REVIEWED_PACKAGE_LOGIC,
            "sdk": sdk_identity, "policy": _CS_POLICY, "rid": _host_dotnet_rid(),
            "framework": "net" + str(sdk_identity["version"]).split(".")[0] + ".0"}


def _cs_capability_fixture(version: str) -> dict[str, str]:
    """Package-free SDK11 solution, shared by the positive and broken-project arms."""
    major = int(version.split(".")[0])
    return {
        "global.json": json.dumps({"sdk": {"version": version, "rollForward": "disable"}}),
        "App.csproj": '<Project Sdk="Microsoft.NET.Sdk"><PropertyGroup>'
                        f'<TargetFramework>net{major}.0</TargetFramework><LangVersion>13.0</LangVersion>'
                        '</PropertyGroup></Project>',
        "App.cs": 'public class App { public int Value => 1; }\n',
        "App.sln": 'Microsoft Visual Studio Solution File, Format Version 12.00\n'
                   'Project("{FAE04EC0-301F-11D3-BF4B-00C04F79EFBC}") = '
                   '"App", "App.csproj", "{B147B0D0-5A0E-4D64-B200-857022000001}"\n'
                   'EndProject\nGlobal\nGlobalSection(SolutionConfigurationPlatforms) = preSolution\n'
                   'Debug|Any CPU = Debug|Any CPU\nEndGlobalSection\n'
                   'GlobalSection(ProjectConfigurationPlatforms) = postSolution\n'
                   '{B147B0D0-5A0E-4D64-B200-857022000001}.Debug|Any CPU.ActiveCfg = Debug|Any CPU\n'
                   '{B147B0D0-5A0E-4D64-B200-857022000001}.Debug|Any CPU.Build.0 = Debug|Any CPU\n'
                   'EndGlobalSection\nEndGlobal\n',
        "negative_project": '<Project Sdk="Microsoft.NET.Sdk"><',
    }


def _cs_capability_identity(spec: HelperSpec, sdk_identity: dict[str, object]) -> dict[str, object]:
    canonical = REPO_ROOT / spec.binaries[0]
    framework = "net" + str(sdk_identity["version"]).split(".")[0] + ".0"
    apphost = canonical.parent / "bin/Release" / framework / _host_dotnet_rid() / "mg-cs-ssa"
    runtime = _cs_runtime_manifest(canonical.parent / "bin/Release")
    bundle = _cs_runtime_file_identity(canonical)
    return {
        "apphost_sha256": hashlib.sha256(apphost.read_bytes()).hexdigest(),
        "dll_sha256": hashlib.sha256(apphost.with_suffix(".dll").read_bytes()).hexdigest(),
        "bundle_sha256": bundle["sha256"],
        "bundle_file": bundle,
        # The receipt's binaries map inventories these same outputs. Bind its
        # relative-path/bytes/type/mode manifest without a second file list.
        "runtime_files_sha256": _cs_json_digest(runtime),
        "sdk": {key: sdk_identity[key] for key in ("version", "sha256")},
        "fixture_sha256": _cs_json_digest(_cs_capability_fixture(str(sdk_identity["version"]))),
    }


def _cs_capability_result_pass(result: object, *, negative: bool) -> bool:
    if not isinstance(result, dict) or type(result.get("exit")) is not int or result["exit"] != 0:
        return False
    stats, errors = result.get("stats"), result.get("errors")
    if (not isinstance(stats, dict) or type(stats.get("schema_version")) is not int
            or stats["schema_version"] != 5 or type(stats.get("source_files")) is not int
            or stats["source_files"] < 0 or not isinstance(errors, list)):
        return False
    if negative:
        # The helper's protocol deliberately returns exit 0 on load failures.
        # Demand a typed failure from the real solution loader, not a timeout,
        # signal, non-JSON output, or merely a different positive-mode string.
        return (stats.get("analysis_status") in ("degraded", "degraded_build", "build_failed", "no_compilation")
                and stats.get("analysis_mode") in ("msbuild", "mixed", "adhoc", "none")
                and bool(errors) and all(isinstance(error, dict)
                    and error.get("scope") == "load" and error.get("level") in ("warning", "error")
                    for error in errors))
    return (stats.get("analysis_mode") == "msbuild" and stats.get("analysis_status") == "ok"
            and stats["source_files"] > 0 and errors == [])


def _cs_capability_problems(spec: HelperSpec, sdk_identity: dict[str, object], probe: object) -> list[str]:
    """A passing result is portable across paths, never across installed bytes."""
    try:
        expected = _cs_capability_identity(spec, sdk_identity)
        if (not isinstance(probe, dict) or type(probe.get("schema_version")) is not int
                or probe["schema_version"] != 1 or probe.get("protocol") != "sdk_solution_loading_v1"):
            return ["cs_ssa: missing or malformed capability receipt"]
        if any(probe.get(key) != value for key, value in expected.items()):
            return ["cs_ssa: capability receipt identity differs from installed binary/runtime closure/SDK/fixture"]
        if (not _cs_capability_result_pass(probe.get("load"), negative=False)
                or not _cs_capability_result_pass(probe.get("negative_control"), negative=True)):
            return ["cs_ssa: capability receipt lacks successful SDK solution/schema and negative checks"]
    except (OSError, KeyError, TypeError, ValueError) as exc:
        return [f"cs_ssa: missing or malformed capability identity: {exc}"]
    return []


def _cs_probe_capability(spec: HelperSpec, dotnet: Path, sdk: Path,
                         sdk_identity: dict[str, object]) -> dict[str, object]:
    """Execute the INSTALLED apphost after every build; bind all delivered forms."""
    if int(str(sdk_identity["version"]).split(".")[0]) < 11:
        raise RuntimeError("cs_ssa: SDK11 or newer is required for the capability fixture")
    before = _cs_capability_identity(spec, sdk_identity)
    canonical = REPO_ROOT / spec.binaries[0]
    apphost = canonical.parent / "bin/Release" / f"net{sdk.name.split('.')[0]}.0" / _host_dotnet_rid() / "mg-cs-ssa"
    results = {}
    with tempfile.TemporaryDirectory(prefix="mg-cs-capability-") as temporary:
        private = Path(temporary).resolve()
        for name in ("home", "tmp", "empty-feed"):
            (private / name).mkdir()
        fixture = _cs_capability_fixture(sdk.name)
        for name, content in fixture.items():
            if name != "negative_project":
                (private / name).write_text(content)
        config = private / "NuGet.Config"
        config.write_text('<configuration><packageSources><clear/></packageSources>'
                          '<fallbackPackageFolders><clear/></fallbackPackageFolders></configuration>')
        env = _cs_build_environment(private, dotnet.parent)
        env["PATH"] = f"{dotnet.parent}:/usr/bin:/bin"
        env["DOTNET_BUNDLE_EXTRACT_BASE_DIR"] = str(private / "bundle")
        # The workspace loads our fixture, not the caller's directory policy.
        # These fixed MSBuild properties also reach the helper's BuildHost.
        env.update({name: "false" for name in (
            "ImportDirectoryBuildProps", "ImportDirectoryBuildTargets", "ImportDirectoryPackagesProps",
            "DiscoverEditorConfigFiles", "DiscoverGlobalAnalyzerConfigFiles",
        )})
        # No package or SDK acquisition: a package-free fixture restored only
        # from an empty local feed and the already selected SDK reference pack.
        subprocess.run((str(dotnet), "exec", "--runtimeconfig", str(sdk / "MSBuild.runtimeconfig.json"),
                        str(sdk / "MSBuild.dll"), "-noAutoResponse", "-nodeReuse:false", "-maxCpuCount:1",
                        "-t:Restore", "-p:NuGetAudit=false", f"-p:RestoreConfigFile={config}",
                        f"-p:RestoreSources={private / 'empty-feed'}", "-p:RestoreFallbackFolders=",
                        "-p:ImportDirectoryBuildProps=false", "-p:ImportDirectoryBuildTargets=false",
                        "-p:ImportDirectoryPackagesProps=false", str(private / "App.csproj")),
                       cwd=private, env=env, capture_output=True, text=True, check=True, timeout=120)
        for negative in (False, True):
            if negative:
                (private / "App.csproj").write_text(fixture["negative_project"])
            result = subprocess.run((str(apphost), str(private / "App.sln"), "--min-confidence=low"),
                                    cwd=private, env=env, capture_output=True, text=True, check=False, timeout=120)
            try:
                payload = json.loads(result.stdout)
                measured = {"exit": result.returncode, "stats": {key: payload["stats"][key] for key in (
                    "schema_version", "analysis_mode", "analysis_status", "source_files")},
                    "errors": [{key: error[key] for key in ("scope", "level")} for error in payload["errors"]]}
                if not _cs_capability_result_pass(measured, negative=negative):
                    raise ValueError(f"unsuccessful native result: {measured}")
            except (ValueError, KeyError, TypeError) as exc:
                raise RuntimeError(f"cs_ssa: capability probe failed, negative={negative}: {exc}; "
                                   f"stderr={result.stderr[-2000:]}") from exc
            results["negative_control" if negative else "load"] = measured
    if _cs_capability_identity(spec, sdk_identity) != before or _cs_toolchain()[2] != sdk_identity:
        raise RuntimeError("cs_ssa: binary or selected SDK changed during capability probe")
    return {"schema_version": 1, "protocol": "sdk_solution_loading_v1", **before, **results}


def _cs_check_input_census(private: Path, sdk_root: Path, sdk_files: object) -> list[dict[str, str]]:
    """Refuse evaluated file inputs outside the attested/private boundary."""
    census = private / "inputs.txt"
    if not census.is_file():
        raise RuntimeError("cs_ssa: evaluated input census missing")
    admitted = {"compile": False, "analyzer": False, "reference": False, "import": False}
    result = []
    for line in census.read_text().splitlines():
        kind, raw = line.split("|", 1)
        path = Path(raw).resolve()
        sdk_bound = (isinstance(sdk_files, dict) and path.is_relative_to(sdk_root)
                     and str(path.relative_to(sdk_root)) in sdk_files)
        if not path.is_file() or not (path.is_relative_to(private) or sdk_bound):
            raise RuntimeError(f"cs_ssa: unbound evaluated {kind} input: {raw}")
        if kind in admitted:
            admitted[kind] = True
        normalized = ("private/" + str(path.relative_to(private)) if path.is_relative_to(private)
                      else "sdk/" + str(path.relative_to(sdk_root)))
        # Generated NuGet imports contain the random private root. Normalize
        # that spelling in this diagnostic census, just as PathMap does for
        # compiler outputs. The authoritative package/SDK hashes stay raw.
        entry = {"kind": kind, "path": normalized}
        if kind == "additional-compile" and path.is_relative_to(private / "obj"):
            # MSBuild's freshly generated incremental cache hashes absolute
            # random paths. It is neither reused nor a semantic compiler
            # input under Rebuild. Keep its census path/origin, without
            # pretending its nondeterministic cache hash is an input proof.
            entry["generated_by"] = "selected_sdk_fresh_intermediates"
        else:
            entry["normalized_sha256"] = hashlib.sha256(path.read_bytes().replace(
                str(private).encode(), b"/_")).hexdigest()
        result.append(entry)
    if not all(admitted.values()):
        raise RuntimeError(f"cs_ssa: incomplete evaluated input census: {admitted}")
    return result


def _cs_check_import_census(private: Path, sdk_root: Path,
                            sdk_files: object, archive_name: str = "build.ProjectImports.zip") -> list[dict[str, str]]:
    """MSBuildAllProjects is partial; the logger records actual import events."""
    archive = private / archive_name
    if not archive.is_file():
        raise RuntimeError("cs_ssa: complete MSBuild import archive missing")
    result = []
    seen = set()
    with zipfile.ZipFile(archive) as imports:
        for member in imports.infolist():
            path = Path(member.filename.replace("\\", "/")).resolve()
            sdk_bound = (isinstance(sdk_files, dict) and path.is_relative_to(sdk_root)
                         and str(path.relative_to(sdk_root)) in sdk_files)
            if (path in seen or not path.is_file()
                    or not (path.is_relative_to(private) or sdk_bound)):
                raise RuntimeError(f"cs_ssa: unbound or duplicate MSBuild import: {path}")
            seen.add(path)
            data = imports.read(member)
            if data != path.read_bytes():
                raise RuntimeError(f"cs_ssa: MSBuild import changed during build: {path}")
            normalized = ("private/" + str(path.relative_to(private)) if path.is_relative_to(private)
                          else "sdk/" + str(path.relative_to(sdk_root)))
            result.append({"path": normalized, "normalized_sha256": hashlib.sha256(data.replace(
                str(private).encode(), b"/_")).hexdigest()})
    if not result:
        raise RuntimeError("cs_ssa: empty MSBuild import archive")
    return sorted(result, key=lambda item: item["path"])


def _cs_source_revision(spec: HelperSpec) -> dict[str, str]:
    """Source-scoped dirtiness is stable when generated outputs are installed."""
    paths = [str(path.relative_to(REPO_ROOT)) for path in source_files(spec)]
    # Deleted tracked inputs are absent from source_files but still make the
    # source revision dirty. Generated bin/obj files never participate.
    for relative in _git("ls-files", "--deleted", "-z", "--", *spec.source_roots).split("\0"):
        path = Path(relative)
        if (relative and not any(part in spec.exclude_segments for part in path.parts)
                and any(path.name.endswith(suffix) for suffix in spec.source_suffixes)):
            paths.append(relative)
    revision = _git("rev-parse", "HEAD").strip()
    if not re.fullmatch(r"[0-9a-f]{40,64}", revision):
        raise RuntimeError("cs_ssa: missing Git source revision")
    return {"MetricGuard.SourceRevision": revision,
            "MetricGuard.SourceDirty": str(bool(_git("status", "--porcelain", "--", *paths))).lower()}


def _cs_build_provenance(spec: HelperSpec, binaries: list[Path], digest: str) -> dict[str, str]:
    """Require the DLL and every runnable bundle to prove the current source."""
    dlls = [path for path in binaries if path.name == "mg-cs-ssa.dll"]
    if not dlls:
        raise RuntimeError("cs_ssa: installed managed DLL with embedded source digest is missing")
    inputs = _cs_build_inputs(spec, digest, _cs_toolchain()[2])
    expected = {"MetricGuard.SourceDigest": digest, "MetricGuard.BuildDigest": _cs_json_digest(inputs)}
    identity: dict[str, str] | None = None
    assembly_hashes = set()
    try:
        for path in dlls:
            data = path.read_bytes()
            metadata = _cs_assembly_metadata(data)
            if (any(metadata.get(key) != value for key, value in expected.items())
                    or not re.fullmatch(r"[0-9a-f]{40,64}", metadata.get("MetricGuard.SourceRevision", ""))
                    or metadata.get("MetricGuard.SourceDirty") not in ("true", "false")):
                raise ValueError(f"{path}: missing or mismatched embedded source identity; expected {expected}")
            if identity is not None and identity != metadata:
                raise ValueError("installed assemblies disagree on embedded source identity")
            identity = metadata
            assembly_hashes.add(hashlib.sha256(data).hexdigest())
        for path in binaries:
            if path.name == "mg-cs-ssa" and (path == REPO_ROOT / spec.binaries[0]
                                            or path.parent.name == "publish"):
                if hashlib.sha256(_cs_bundle_assembly(path)).hexdigest() not in assembly_hashes:
                    raise ValueError(f"{path}: bundled assembly differs from installed managed DLL")
    except (OSError, ValueError, KeyError, IndexError, struct.error, zlib.error) as exc:
        raise RuntimeError(f"cs_ssa: cannot attest embedded assembly identity: {exc}") from exc
    assert identity is not None
    return identity


def _install_cs_output(source: str | Path, destination: str | Path) -> str:
    """Replace a generated file without writing through an old dependency link."""
    target = Path(destination)
    with tempfile.NamedTemporaryFile(dir=target.parent, delete=False) as temporary:
        staged = Path(temporary.name)
    try:
        shutil.copy2(source, staged)
        os.replace(staged, target)
    finally:
        staged.unlink(missing_ok=True)
    return str(target)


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
        _cs_validate_project(REPO_ROOT / spec.source_roots[0] / "MgCsSsa.csproj")
        aggregate, per_file = source_aggregate(spec)
        if not per_file:
            raise RuntimeError("cs_ssa: cannot build an empty source map")
        dotnet, sdk, sdk_identity = _cs_toolchain()
        inputs = _cs_build_inputs(spec, aggregate, sdk_identity)
        identity = {"MetricGuard.SourceDigest": aggregate,
                    "MetricGuard.BuildDigest": _cs_json_digest(inputs), **_cs_source_revision(spec)}
        with tempfile.TemporaryDirectory(prefix="mg-cs-ssa-build-") as temporary:
            # Roslyn canonicalizes /tmp to /private/tmp on macOS. PathMap must
            # use that same real path or random roots leak into PDBs and DLLs.
            private = Path(temporary).resolve()
            (private / "tmp").mkdir()
            (private / "home").mkdir()
            build_dotnet, build_sdk = _cs_snapshot_toolchain(private, dotnet, sdk, sdk_identity["files"])
            packages_before = _cs_extract_packages(inputs["packages"], _cs_archive_roots(), private,
                                                    (build_dotnet, build_sdk))
            source_root = private / "source"
            for relative, digest in per_file.items():
                content = (REPO_ROOT / relative).read_bytes()
                if hashlib.sha256(content).hexdigest() != digest:
                    raise RuntimeError(f"cs_ssa: source changed while copying {relative}")
                target = source_root / relative
                target.parent.mkdir(parents=True, exist_ok=True)
                target.write_bytes(content)
            project = source_root / "metricguard/scanners/deep_scan/csharp"
            # These are compiler inputs, not a sidecar assertion made after
            # compilation. The static verifier reads the resulting attributes.
            generated = project / "FactoryBuildIdentity.g.cs"
            if generated.exists():
                raise RuntimeError("cs_ssa: source map collides with reserved build identity input")
            generated.write_text("\n".join(
                f'[assembly: System.Reflection.AssemblyMetadata("{key}", "{value}")]'
                for key, value in sorted(identity.items())
            ) + "\n", encoding="utf-8")
            output = private / "publish"
            build = private / "build"
            intermediate = private / "obj"
            build_env = _cs_build_environment(private, build_dotnet.parent)
            config = private / "NuGet.Config"
            config.write_text('<configuration><packageSources><clear/><add key="private" value="'
                              + str(private / "feed") + '"/></packageSources>'
                              '<fallbackPackageFolders><clear/></fallbackPackageFolders>'
                              '<packageSourceMapping><clear/></packageSourceMapping></configuration>')
            census_target = private / "InputCensus.targets"
            census_target.write_text(
                '<Project><Target Name="MetricGuardInputCensus" BeforeTargets="CoreCompile">'
                '<ItemGroup><_MgImports Include="$(MSBuildAllProjects)" /></ItemGroup>'
                '<WriteLinesToFile File="' + str(private / "inputs.txt") + '" Overwrite="true" Lines="'
                "@(Compile->'compile|%(FullPath)');@(Analyzer->'analyzer|%(FullPath)');"
                "@(ReferencePathWithRefAssemblies->'reference|%(FullPath)');"
                "@(AdditionalFiles->'additional|%(FullPath)');@(EmbeddedResource->'resource|%(FullPath)');"
                "@(EditorConfigFiles->'editorconfig|%(FullPath)');"
                "@(GlobalAnalyzerConfigFiles->'globalconfig|%(FullPath)');"
                "@(EmbeddedFiles->'embedded|%(FullPath)');"
                "@(CustomAdditionalCompileInputs->'additional-compile|%(FullPath)');"
                "@(AddModules->'module|%(FullPath)');@(LinkResource->'link-resource|%(FullPath)');"
                "@(_CoreCompileResourceInputs->'compile-resource|%(FullPath)');"
                "@(CompiledLicenseFile->'license|%(FullPath)');"
                "@(Content->'content|%(FullPath)');@(None->'none|%(FullPath)');"
                "@(_MgImports->'import|%(FullPath)')"
                '" /></Target></Project>'
            )
            # SDK extensions under the selected SDK are bound by its manifest;
            # user and machine wildcard imports are disabled as well.
            imports = tuple(f"-p:Import{location}{when}{family}=false"
                            for location in ("ByWildcard", "UserLocationsByWildcard")
                            for when in ("Before", "After")
                            for family in ("MicrosoftCommonProps", "MicrosoftCommonTargets",
                                           "MicrosoftCSharpTargets", "MicrosoftCommonCrossTargetingTargets"))
            copy_families = ("CopyLocal", "AdditionalFiles", "CopyFilesToOutputDirectory",
                             "CopyAdditionalFiles", "PublishFiles")
            private_links = tuple(f"-p:Create{kind}LinksFor{family}IfPossible={enabled}"
                                  for family in copy_families
                                  for kind, enabled in (("Hard", "true"), ("Symbolic", "false")))
            command = (str(build_dotnet), "exec", "--runtimeconfig", str(build_sdk / "MSBuild.runtimeconfig.json"),
                 str(build_sdk / "MSBuild.dll"), "-noAutoResponse", "-nodeReuse:false", "-maxCpuCount:1",
                 # In particular, import-archive collection IO warnings must
                 # refuse attestation. Keep the existing, required legacy
                 # extraction compatibility notice visible as a warning.
                 "-warnAsError", "-warnNotAsError:NETSDK1244",
                 "-verbosity:minimal", f"-p:CustomAfterMicrosoftCommonTargets={census_target}",
                 f"-bl:{private / 'build.binlog'};ProjectImports=ZipFile",
                 f"-p:RoslynTargetsPath={build_sdk / 'Roslyn'}",
                 f"-p:CSharpCoreTargetsPath={build_sdk / 'Roslyn/Microsoft.CSharp.Core.targets'}",
                 # Empty global overrides force the SDK task's managed csc
                 # resolver. A nonempty ToolExe asks ToolTask to execute the
                 # DLL directly, bypassing the selected dotnet host on Unix.
                 "-p:CscToolPath=", "-p:CscToolExe=",
                 "-p:CscEnvironment=", "-p:CompilerResponseFile=",
                 "-p:DiscoverEditorConfigFiles=false", "-p:DiscoverGlobalAnalyzerConfigFiles=false",
                 "-t:Rebuild,Publish",
                 f"-p:MgCsSsaTargetFramework={inputs['framework']}",
                 "-p:RestorePackagesWithLockFile=true", "-p:RestoreLockedMode=true",
                 f"-p:RestoreConfigFile={config}", f"-p:RestoreSources={private / 'feed'}",
                 f"-p:RestorePackagesPath={private / 'packages'}", "-p:RestoreFallbackFolders=",
                 "-p:RestoreAdditionalProjectSources=", "-p:RestoreAdditionalProjectFallbackFolders=",
                 "-p:NuGetAudit=false", f"-p:MSBuildUserExtensionsPath={private / 'extensions'}/",
                 *imports, *private_links,
                 "-p:Configuration=Release", "-p:SelfContained=true",
                 f"-p:RuntimeIdentifier={rid}", "-p:PublishSingleFile=true",
                 "-p:_IsPublishing=true",
                 "-p:PublishReadyToRun=false", f"-p:OutputPath={build}/",
                 f"-p:BaseIntermediateOutputPath={intermediate}/",
                 f"-p:IntermediateOutputPath={intermediate}/compile/",
                 f"-p:MSBuildProjectExtensionsPath={intermediate}/",
                 "-p:Deterministic=true", "-p:ContinuousIntegrationBuild=true",
                 # Generated assembly inputs and PDB paths live outside the
                 # source directory too; map the entire private build root.
                 f"-p:PathMap={private}=/_/",
                 "-p:ImportDirectoryBuildProps=false", "-p:ImportDirectoryBuildTargets=false",
                 "-p:ImportDirectoryPackagesProps=false",
                 "-p:EnableSourceControlManagerQueries=false", "-p:EnableSourceLink=false",
                 "-p:UseSharedCompilation=false",
                 f"-p:PublishDir={output}/")
            restore_command = tuple(arg for arg in command if arg != "-t:Rebuild,Publish"
                                    and not arg.startswith("-bl:")) + (
                "-t:Restore", f"-bl:{private / 'restore.binlog'};ProjectImports=ZipFile")
            subprocess.run(restore_command, cwd=project, env=build_env, check=True, timeout=600)
            restored_inputs = _cs_check_import_census(private, build_dotnet.parent, sdk_identity["files"],
                                                      "restore.ProjectImports.zip")
            if _cs_package_tree(private / "packages") != packages_before:
                raise RuntimeError("cs_ssa: locked restore changed verified package inputs")
            # Compile reads the restored expanded files, never archive cache
            # payloads. Retiring our verified cache frees room for the bundle;
            # package-owned content files are preserved byte-for-byte.
            for key in inputs["packages"]:
                name, version = key.split("/")
                (private / "packages" / key / f"{name}.{version}.nupkg").unlink()
            shutil.rmtree(private / "feed")
            packages_before = _cs_package_tree(private / "packages")
            subprocess.run(command, cwd=project, env=build_env, check=True, timeout=600)
            binary = output / "mg-cs-ssa"
            if not binary.is_file() or binary.stat().st_size == 0:
                raise FileNotFoundError("cs_ssa: publish did not produce a nonempty helper")
            required = ("mg-cs-ssa", "mg-cs-ssa.dll", "mg-cs-ssa.deps.json",
                        "mg-cs-ssa.runtimeconfig.json")
            if any(not (build / name).is_file() or (build / name).stat().st_size == 0
                   for name in required):
                raise FileNotFoundError("cs_ssa: fresh apphost/DLL/runtime manifests missing")
            runtime = json.loads((build / "mg-cs-ssa.runtimeconfig.json").read_text())
            framework = runtime["runtimeOptions"]["tfm"]
            if not isinstance(framework, str) or not re.fullmatch(r"net\d+\.\d+", framework):
                raise ValueError(f"cs_ssa: invalid built target framework {framework!r}")
            canonical = REPO_ROOT / spec.binaries[0]
            local = canonical.parent / "bin/Release" / framework / rid
            present = present_binaries(spec)
            foreign = [str(path.relative_to(REPO_ROOT)) for path in present
                       if path != canonical and not path.is_relative_to(local)]
            if foreign:
                raise RuntimeError(
                    f"cs_ssa: refusing to attest outputs this {framework}/{rid} build did not "
                    f"produce: {', '.join(foreign)}"
                )
            # Do not carry stale, unpublished dependencies into a new successful
            # capability result. Reuse the fresh build's complete output map;
            # the optional legacy publish alias is installed separately below.
            output_manifest = _cs_runtime_manifest(build)
            unpublished = sorted(set(_cs_runtime_manifest(local)) - set(output_manifest)
                                 - {"publish/mg-cs-ssa"})
            if unpublished:
                raise RuntimeError("cs_ssa: installed runtime contains files this build did not produce: "
                                   + ", ".join(unpublished))
            # Refuse source movement during compilation before changing any
            # installed output or receipt. record() repeats the binary/source
            # check, closing the remaining build-to-record interval.
            if source_aggregate(spec) != (aggregate, per_file) or _cs_source_revision(spec) != {
                key: value for key, value in identity.items()
                if key in ("MetricGuard.SourceRevision", "MetricGuard.SourceDirty")
            }:
                raise RuntimeError("cs_ssa: source identity changed during build")
            if (_cs_toolchain()[2] != sdk_identity
                    or _cs_package_tree(private / "toolchain") != _cs_sdk_image_files(sdk, sdk_identity["files"])
                    or _cs_package_tree(private / "packages") != packages_before):
                raise RuntimeError("cs_ssa: SDK or private package inputs changed during build")
            evaluated_inputs = _cs_check_input_census(private, build_dotnet.parent, sdk_identity["files"])
            imported_inputs = _cs_check_import_census(private, build_dotnet.parent, sdk_identity["files"])
            # No extra restore package may escape the committed lock census,
            # including implicit runtime/host/targeting PackageDownload inputs.
            if json.loads((project / "packages.lock.json").read_text()) != json.loads(
                    (REPO_ROOT / spec.source_roots[0] / "packages.lock.json").read_text()):
                raise RuntimeError("cs_ssa: restore changed the committed package lock")
            if (_cs_assembly_metadata((build / "mg-cs-ssa.dll").read_bytes()) != identity
                    or _cs_bundle_assembly(binary) != (build / "mg-cs-ssa.dll").read_bytes()):
                raise RuntimeError("cs_ssa: compiler output does not embed the build source identity")
            # Retire verified restore material before installing the outputs:
            # do not keep a second extracted dependency tree during the copy.
            shutil.rmtree(private / "packages")
            shutil.rmtree(private / "toolchain")
            # All local apphost dependencies and manifests come from this
            # isolated build, including on incremental/repeat invocations.
            # Obsolete framework/RID outputs are refused before installation;
            # supported override consumers can never select a stale attested
            # apphost left behind by a different framework build.
            shutil.copytree(build, local, dirs_exist_ok=True, copy_function=_install_cs_output)
            for target in [canonical, *(path for path in present
                                        if path.parent == local / "publish"
                                        and path.name == "mg-cs-ssa")]:
                _install_cs_output(binary, target)
                if target != canonical:
                    output_manifest[str(target.relative_to(local))] = _cs_runtime_file_identity(target)
            if _cs_runtime_manifest(local) != output_manifest:
                raise RuntimeError("cs_ssa: installed runtime differs from the complete build output manifest")
        capability = _cs_probe_capability(spec, dotnet, sdk, sdk_identity)
        receipt_path = record(spec, cs_capability=capability)
        receipt = json.loads(receipt_path.read_text())
        receipt["cs_build_inputs"] = inputs
        receipt["cs_evaluated_inputs"] = evaluated_inputs
        receipt["cs_imported_inputs"] = imported_inputs
        receipt["cs_restore_imported_inputs"] = restored_inputs
        receipt["cs_scrubbed_environment_names"] = sorted(os.environ)
        receipt_path.write_text(json.dumps(receipt, sort_keys=True, indent=2) + "\n")
        return receipt_path
    if spec.name == "go_ssa":
        if len(spec.binaries) != 2:
            raise ValueError("go_ssa: atomic build requires exactly two tracked outputs")
        build_script = REPO_ROOT / "scripts/build_go_ssa.sh"
        base_env, boundary = _prepare_go_build()
        with tempfile.TemporaryDirectory(prefix="mg-go-ssa-build-") as temporary:
            temporary_dir = Path(temporary)
            private_cache = temporary_dir / "modules"
            boundary["module_binding"] = _snapshot_go_modules(base_env, private_cache)
            base_env = base_env | {"GOMODCACHE": str(private_cache)}
            host_output = temporary_dir / "mg-go-ssa"
            linux_output = temporary_dir / "mg-go-ssa-linux-amd64"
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
            if _go_root_identity(Path(base_env["GOROOT"])) != boundary["goroot"]:
                raise RuntimeError("go_ssa: GOROOT inputs changed during controlled build")
            modules = boundary["module_binding"]["modules"]
            if _go_module_list(base_env) != [{"path": row["path"], "version": row["version"]} for row in modules] or _go_module_binding(private_cache, modules) != boundary["module_binding"]:
                raise RuntimeError("go_ssa: private module inputs changed during hermetic build")
            boundary["environments"] = dict(zip(spec.binaries, (base_env, linux_env), strict=True))
            reader_probe = _probe_go_reader(host_output, base_env)
            for output, relative_target in zip(outputs, spec.binaries, strict=True):
                # TMPDIR can be tmpfs on AL2023. Stage beside the destination
                # so the final rename is atomic and cannot fail with EXDEV.
                target = REPO_ROOT / relative_target
                with tempfile.NamedTemporaryFile(prefix=".mg-go-install-", dir=target.parent, delete=False) as staged:
                    staged_path = Path(staged.name)
                try:
                    shutil.copy2(output, staged_path)
                    os.replace(staged_path, target)
                finally:
                    staged_path.unlink(missing_ok=True)
        return record(spec, go_boundary=boundary, go_reader_probe=reader_probe)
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
