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
  a receipt: the SHA-256 of the exact source set the publish consumed.  A
  helper present without a matching receipt is unattested and fails.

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
import subprocess
import sys
import tempfile
from dataclasses import dataclass, field
from pathlib import Path
from zipfile import ZipFile

REPO_ROOT = Path(__file__).resolve().parents[2]
RECEIPT_NAME = "helper_build_identity.json"
# Receipt schema is per helper, because only go_ssa gained a new attested
# surface. go_ssa 2 additionally persists the module dependency records embedded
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


def record(spec: HelperSpec, *, go_boundary: dict | None = None, go_reader_probe: dict | None = None) -> Path:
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
