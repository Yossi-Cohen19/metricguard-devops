#!/usr/bin/env python3
"""Bind the reviewed toolchain frontier to the engine's version-bearing inputs.

``--check`` is deliberately offline. ``--write`` refreshes source identity and
mechanically derivable limits; it never infers a Go export-format compatibility
grant from an x/tools release number. Re-run the compiler/loader probe before
raising that reviewed limit.
"""

from __future__ import annotations

import argparse
import base64
import hashlib
import importlib.util
import json
import os
import re
import subprocess
import sys
import tomllib
from pathlib import Path
from zipfile import ZipFile

ROOT = Path(__file__).resolve().parents[2]
DECLARATION = Path("metricguard/data/toolchain_support.json")
GO_MOD = Path("metricguard/scanners/deep_scan/go/analyzer/go.mod")
GO_SUM = GO_MOD.with_name("go.sum")
GO_BINARY = Path("metricguard/scanners/deep_scan/go/analyzer/mg-go-ssa")
GO_READER_EVIDENCE = Path("metricguard/data/go_reader_probe.json")
CS_PROJ = Path("metricguard/scanners/deep_scan/csharp/MgCsSsa.csproj")
TS_DIR = Path("metricguard/scanners/deep_scan/typescript")
JAVA_DIR = Path("metricguard/scanners/deep_scan/java")


def _go_factory():
    # Load the verifier beside this script, including direct path execution in
    # source-only fixtures. Never import a different installed checkout.
    spec = importlib.util.spec_from_file_location(
        "_toolchain_helper_identity", ROOT / "scripts/factory/helper_build_identity.py",
    )
    assert spec is not None and spec.loader is not None
    module = importlib.util.module_from_spec(spec)
    sys.modules[spec.name] = module
    spec.loader.exec_module(module)
    return module


def _go_factory_problems(root: Path, expected: dict) -> list[str]:
    return _go_factory().go_factory_provenance_problems(root, expected)


def _text(root: Path, relative: Path) -> str:
    return (root / relative).read_text(encoding="utf-8")


def _sha256(root: Path, relative: Path) -> str:
    return hashlib.sha256((root / relative).read_bytes()).hexdigest()


def probe_results_sha256(results: list) -> str:
    """Bind the reviewed measurements without depending on JSON formatting."""
    return hashlib.sha256(json.dumps(results, sort_keys=True, separators=(",", ":")).encode()).hexdigest()


def _manifest_value(text: str, name: str) -> str | None:
    """Read a literal scalar from a repository-owned engine build manifest."""
    match = re.search(rf"<{name}>\s*([^<]+?)\s*</{name}>", text)
    return match.group(1) if match else None


def _cs_target_framework(root: Path, project: str) -> str:
    """Resolve the factory override from the receipt checked before admission.

    The source default is not the framework compiled by the selected SDK.
    Required factory verification below binds this value to the installed DLL,
    build inputs and native capability; --write publishes only after it passes.
    """
    framework = _manifest_value(project, "TargetFramework")
    if framework == "$(MgCsSsaTargetFramework)":
        receipt = json.loads((root / CS_PROJ.parent / "helper_build_identity.json").read_text())
        framework = receipt["cs_build_inputs"]["framework"]
    if not isinstance(framework, str) or not re.fullmatch(r"net\d+\.\d+", framework):
        raise ValueError("dotnet: helper framework is missing or not bound to a literal build target")
    return framework


def compiler_options(root: Path = ROOT) -> dict:
    """Read accepted enum spellings from the compiler actually loaded by SSA."""
    script = """
const ts = require(process.argv[1]);
const options = {};
for (const name of ['target', 'lib', 'module', 'moduleResolution']) {
  const declaration = ts.optionDeclarations.find(x => x.name === name);
  const type = declaration.type === 'list' ? declaration.element.type : declaration.type;
  if (!(type instanceof Map)) throw new Error('Unexpected compiler option schema: ' + name);
  options[name] = [...type.keys()].sort();
}
process.stdout.write(JSON.stringify(options));
"""
    result = subprocess.run(
        ["node", "-e", script, str((root / TS_DIR / "node_modules/typescript").resolve())],
        text=True, capture_output=True, check=True, timeout=15,
    )
    return json.loads(result.stdout)


def compiler_option_names(root: Path = ROOT) -> list[str]:
    script = """
const ts = require(process.argv[1]);
process.stdout.write(JSON.stringify(ts.optionDeclarations.map(x => x.name).sort()));
"""
    result = subprocess.run(
        ["node", "-e", script, str((root / TS_DIR / "node_modules/typescript").resolve())],
        text=True, capture_output=True, check=True, timeout=15,
    )
    return json.loads(result.stdout)


def engine_sources(root: Path = ROOT, *, go_only: bool = False) -> dict:
    """Return stable identities, excluding machine-local installed versions."""
    go_mod = _text(root, GO_MOD)
    go_language = re.search(r"(?m)^go\s+(\S+)", go_mod)
    go_tools = re.search(r"golang.org/x/tools\s+(\S+)", go_mod)
    if not go_language or not go_tools:
        raise ValueError("Go analyzer language/x/tools declaration is missing")
    binary_metadata = subprocess.run(
        ["go", "version", "-m", str(root / GO_BINARY)],
        env={**os.environ, "GOENV": "off", "GOTOOLCHAIN": "local", "GOTELEMETRY": "off"},
        text=True, capture_output=True, check=True, timeout=15,
    ).stdout
    binary_compiler = re.search(r": (go\S+)\s*\n", binary_metadata)
    binary_tools = re.search(
        r"(?m)^\s*dep\s+golang.org/x/tools\s+(\S+)\s+(h1:\S+)[^\S\n]*$",
        binary_metadata,
    )
    if not binary_compiler or not binary_tools:
        raise ValueError("Go analyzer binary has no observable compiler/x/tools build metadata")
    # A replacement's effective reader is not the version on its `dep` line.
    # Refuse it rather than silently certifying the original module version.
    if re.match(r"\s*=>", binary_metadata[binary_tools.end():]):
        raise ValueError("Go analyzer binary replaces x/tools; re-establish reader identity and evidence")
    if f"golang.org/x/tools {binary_tools.group(1)} {binary_tools.group(2)}" not in _text(root, GO_SUM).splitlines():
        raise ValueError("Go analyzer binary x/tools checksum is not pinned in go.sum")
    cs = _text(root, CS_PROJ)
    # EC2 admits Go before C# is built; only full admission resolves its receipt.
    cs_framework = _manifest_value(cs, "TargetFramework") if go_only else _cs_target_framework(root, cs)
    ts_package = json.loads(_text(root, TS_DIR / "package.json"))
    ts_lock = json.loads(_text(root, TS_DIR / "package-lock.json"))
    java_pom = _text(root, JAVA_DIR / "pom.xml")
    jdt = next((
        _manifest_value(dep, "version")
        for dep in re.findall(r"<dependency>(.*?)</dependency>", java_pom, re.S)
        if _manifest_value(dep, "artifactId") == "org.eclipse.jdt.core"
    ), None)
    if not jdt or not cs_framework:
        raise ValueError("JDT dependency or C# helper framework declaration is missing")
    with ZipFile(root / JAVA_DIR / "mg-java-ssa.jar") as archive:
        java_core = archive.read("org/eclipse/jdt/core/JavaCore.class")
    levels = [int(value) for value in re.findall(rb"VERSION_(\d+)", java_core)]
    if not levels:
        raise ValueError("JDT jar exposes no language version constants")
    java_main = _text(root, JAVA_DIR / "src/main/java/io/metricguard/ssa/Main.java")
    if "String languageLevel = JavaCore.latestSupportedJavaVersion();" not in java_main:
        raise ValueError("Java parser compliance selection changed; re-establish its frontier")
    project = tomllib.loads(_text(root, Path("pyproject.toml")))["project"]
    semgrep = next((
        spec for spec in project["optional-dependencies"]["semgrep"]
        if spec.startswith("semgrep")
    ), None)
    if not semgrep:
        raise ValueError("Semgrep dependency declaration is missing")
    launcher = _text(root, Path("scripts/ec2/open_ec2_active_findings_scan.sh"))
    deployment_compilers = sorted(set(re.findall(r"go(\d+\.\d+\.\d+)\.linux-arm64\.tar\.gz", launcher)))
    if len(deployment_compilers) != 1:
        raise ValueError("Round Go bootstrap compiler is not a single explicit version")
    deployment_python = sorted(set(re.findall(r"\bpython(3\.\d+)(?=[ \"-])", launcher)))
    shard = _text(root, Path("scripts/ec2/run_active_findings_shard.sh"))
    shard_interpreter = re.search(r"\bpython(3\.\d+)\s+-m\s+venv\b", shard)
    if not shard_interpreter:
        raise ValueError("Round scanner virtualenv interpreter is not explicitly declared")
    return {
        "go": {
            "path": str(GO_MOD),
            "language": go_language.group(1),
            "x_tools": go_tools.group(1),
            "manifest_sha256": _sha256(root, GO_MOD),
            "binary_path": str(GO_BINARY),
            "binary_compiler": binary_compiler.group(1),
            "binary_x_tools": binary_tools.group(1),
            "binary_x_tools_sum": binary_tools.group(2),
            "deployment_compiler": deployment_compilers[0],
        },
        "dotnet": {
            "path": str(CS_PROJ),
            "target_framework": cs_framework,
            "roll_forward": _manifest_value(cs, "RollForward") or "default",
            "self_contained": _manifest_value(cs, "SelfContained"),
            "manifest_sha256": _sha256(root, CS_PROJ),
        },
        "typescript": {
            "path": str(TS_DIR / "package-lock.json"),
            "requested": ts_package["dependencies"]["typescript"],
            "resolved": ts_lock["packages"]["node_modules/typescript"]["version"],
            "integrity": ts_lock["packages"]["node_modules/typescript"].get("integrity"),
        },
        "java": {
            "path": str(JAVA_DIR / "pom.xml"),
            "jdt": jdt,
            "compliance_selection": "JavaCore.latestSupportedJavaVersion()",
            "jar_latest_version_constant": str(max(levels)),
            "jar_sha256": _sha256(root, JAVA_DIR / "mg-java-ssa.jar"),
        },
        "python": {
            "path": "pyproject.toml",
            "requires_python": project["requires-python"],
            "ec2_interpreters": deployment_python,
            "round_scan_interpreter": shard_interpreter.group(1),
        },
        "semgrep": {"path": "pyproject.toml", "requirement": semgrep},
    }


def _cs_factory_problems(root: Path) -> list[str]:
    """C# support requires measured SDK loading for the installed helper bytes."""
    result = subprocess.run(
        [sys.executable, str(root / "scripts/factory/helper_build_identity.py"),
         "verify", "cs_ssa", "--required"],
        cwd=root, text=True, capture_output=True, check=False, timeout=120,
    )
    if result.returncode != 0:
        return ["dotnet: required C# build/capability receipt failed: "
                + (result.stderr or result.stdout).strip()]
    return []


def validate_go_evidence(go: dict, source: dict, root: Path) -> list[str]:
    """Check the portable, reviewed source/archive/native measurement artifact."""
    measurement = go["reader_measurement"]
    if (
        measurement.get("evidence") != str(GO_READER_EVIDENCE)
        or measurement.get("evidence_sha256") != _sha256(root, GO_READER_EVIDENCE)
    ):
        return ["go: measured evidence artifact changed; re-probe and review"]
    evidence = json.loads(_text(root, GO_READER_EVIDENCE))
    if (
        evidence.get("schema_version") != 1 or evidence.get("engine_source") != source
        or evidence.get("probe_results") != go.get("probe_results")
        or evidence.get("supported_export_data_versions") != go.get("supported_export_data_versions")
        or any(evidence.get(key) != measurement.get(key) for key in ("helper_sha256", "export_reader_source"))
    ):
        return ["go: declaration differs from measured reader evidence"]
    reader_source = evidence["export_reader_source"]
    source_text = evidence["export_reader_source_text"]
    versions = [int(value) for value in re.findall(r"(?m)^\s*V(\d+)\b", source_text)]
    version_block = re.search(r"(?ms)^const \(\n.*?\bnumVersions = iota", source_text)
    if version_block is None:
        return ["go: measured reader source has no export version table"]
    first_line = source_text[:version_block.start()].count("\n") + 1
    last_line = source_text[:version_block.end()].count("\n") + 1
    if (
        reader_source.get("module") != f"golang.org/x/tools@{source['binary_x_tools']}"
        or reader_source.get("file") != "internal/pkgbits/version.go"
        or reader_source.get("lines") != f"{first_line}-{last_line}"
        or reader_source.get("sha256") != hashlib.sha256(source_text.encode()).hexdigest()
        or versions != go["supported_export_data_versions"]
    ):
        return ["go: supported export versions differ from measured reader source"]
    for row in evidence["probe_results"]:
        archive = base64.b64decode(evidence["archives"][row["compiler"]], validate=True)
        marker = b"\n$$B\nu"
        offset = archive.index(marker) + len(marker)
        export_version = int.from_bytes(archive[offset:offset + 4], "little")
        if (
            hashlib.sha256(archive).hexdigest() != row["archive_sha256"]
            or export_version != row["export_data_version"]
            or not re.search(rb"go object [^\n]+ go" + re.escape(row["compiler"].encode()) + rb" ", archive)
        ):
            return ["go: compiler probe differs from retained archive evidence"]
        if row["mode"] == "compile_and_load":
            stats = evidence["native_load_stats"][row["compiler"]]
            if any(type(stats.get(key)) is not int for key in (
                "type_check_errors", "packages_loaded", "production_analysis_failure_count",
            )) or any(stats.get(key) != row.get(key) for key in (
                "analysis_status", "type_check_errors", "packages_loaded", "production_analysis_failure_count",
            )):
                return ["go: compiler probe differs from measured native load"]
    return []


def validate_go_measurement(go: dict, source: dict, root: Path) -> list[str]:
    """Reader replacement and frontier expansion require new reviewed probes.

    The historical measurement establishes the reviewed frontier. Every native
    rebuild must additionally pass the factory's real-loader archive probes,
    bound to its exact installed bytes by go_factory_provenance_problems.
    """
    problems = []
    measurement = go.get("reader_measurement", {})
    if not isinstance(measurement, dict):
        return ["go: missing measured reader evidence"]
    problems.extend(validate_go_evidence(go, source, root))
    if measurement.get("engine_source") != source:
        problems.append("go: refresh measured evidence for the actual reader identity")
    versions = go.get("supported_export_data_versions")
    if (
        not isinstance(versions, list) or not versions
        or any(type(value) is not int or value < 0 for value in versions)
    ):
        return [*problems, "go: missing measured export versions"]
    if versions != measurement.get("supported_export_data_versions"):
        problems.append("go: export versions changed; refresh measured reader evidence")
    results = go.get("probe_results", [])
    if not isinstance(results, list) or probe_results_sha256(results) != measurement.get("probe_results_sha256"):
        return [*problems, "go: compiler probes changed; refresh measured reader evidence"]
    successful = []
    for row in results:
        if not isinstance(row, dict) or not re.fullmatch(r"\d+\.\d+\.\d+", str(row.get("compiler", ""))):
            problems.append("go: malformed measured compiler probe")
            continue
        if row.get("reader_complete") is not True or row.get("export_data_version") not in (versions or []):
            problems.append("go: compiler probe lacks a complete supported export read")
            continue
        if (
            row.get("mode") == "compile_and_load" and row.get("analysis_status") == "ok"
            and type(row.get("type_check_errors")) is int and row["type_check_errors"] == 0
            and type(row.get("packages_loaded")) is int and row["packages_loaded"] > 0
            and type(row.get("production_analysis_failure_count")) is int
            and row["production_analysis_failure_count"] == 0
        ):
            successful.append(tuple(map(int, row["compiler"].split("."))))
        elif row.get("mode") != "archive_read":
            problems.append("go: compiler/load probe is not successful")
    frontier = go.get("max_supported", "")
    if re.fullmatch(r"\d+\.\d+\.\d+", str(frontier)):
        if not successful or tuple(map(int, frontier.split("."))) > max(successful):
            problems.append("go: supported frontier exceeds successful measured compiler probes")
    else:
        problems.append("go: supported frontier must include an exact patch")
    return problems


def validate_declaration(declaration: dict, root: Path = ROOT, *, go_only: bool = False) -> list[str]:
    """Return all binding failures; unknown/missing fields cannot pass."""
    problems = []
    if declaration.get("schema_version") != 1:
        problems.append("unsupported declaration schema_version")
    actual = engine_sources(root, go_only=go_only)
    if not go_only:
        problems.extend(_cs_factory_problems(root))
    problems.extend(_go_factory_problems(
        root, declaration.get("toolchains", {}).get("go", {}).get("factory_build_boundary", {}),
    ))
    problems.extend(validate_go_measurement(declaration.get("toolchains", {}).get("go", {}), actual["go"], root))
    if actual["go"]["binary_x_tools"] != actual["go"]["x_tools"]:
        problems.append("go: analyzer binary x/tools differs from source manifest; rebuild and re-probe")
    go_frontier = declaration.get("toolchains", {}).get("go", {}).get("max_supported")
    if not isinstance(go_frontier, str) or not re.fullmatch(r"\d+(?:\.\d+){1,2}", go_frontier):
        problems.append("go: supported frontier must be a numeric compiler version")
    elif tuple(map(int, actual["go"]["deployment_compiler"].split("."))) > tuple(map(int, go_frontier.split("."))):
        problems.append("go: round bootstrap compiler exceeds the verified reader frontier")
    for name, value in actual.items():
        if go_only and name != "go":
            continue
        if declaration.get("engine_sources", {}).get(name) != value:
            problems.append(f"{name}: engine source identity changed; re-probe and refresh declaration")
        if not declaration.get("toolchains", {}).get(name, {}).get("max_supported"):
            problems.append(f"{name}: missing supported frontier")
    bundled = root / TS_DIR / "node_modules/typescript/package.json"
    if not go_only and bundled.exists():
        bundled_version = json.loads(bundled.read_text(encoding="utf-8"))["version"]
        if bundled_version != actual["typescript"]["resolved"]:
            problems.append("typescript: installed bundle differs from package-lock.json")
        if declaration.get("toolchains", {}).get("typescript", {}).get("compiler_options") != compiler_options(root):
            problems.append("typescript: accepted compiler options changed; re-probe and refresh declaration")
        if declaration.get("toolchains", {}).get("typescript", {}).get("compiler_option_names") != compiler_option_names(root):
            problems.append("typescript: accepted compiler option names changed; re-probe and refresh declaration")
    return problems


def local_go_declaration(root: Path, declaration: dict) -> dict:
    """Rebind only a local factory's GOROOT/target, retaining reviewed inputs.

    A box rebuild does not establish a new reader frontier. Its module content
    set, compiler/reader identity and recipe must match the reviewed declaration.
    The factory verifier requires a passing behavioural receipt for the exact
    installed helper before allowing a GOROOT rebind. The recipe carries the
    accidental/environmental drift threat model, including its same-user limit.
    The default check/write modes never perform this rebind.
    """
    factory = _go_factory()
    factory.REPO_ROOT = root
    problems = factory.verify(factory.HELPERS["go_ssa"], required=True)
    if problems:
        raise ValueError("; ".join(problems))
    receipt = json.loads((root / factory.HELPERS["go_ssa"].receipt_path).read_text())
    boundary = receipt["go_build_provenance"]["build_input_boundary"]
    reviewed = declaration["toolchains"]["go"]["factory_build_boundary"]
    if any(boundary.get(key) != reviewed.get(key) for key in ("policy", "module_binding")):
        raise ValueError("go: local build recipe/module binding differs from reviewed declaration")
    declaration["toolchains"]["go"]["factory_build_boundary"] = {
        key: boundary[key] for key in ("policy", "goroot", "host_target", "module_binding")
    }
    return declaration


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--root", type=Path, default=ROOT)
    parser.add_argument("--declaration", type=Path)
    mode = parser.add_mutually_exclusive_group()
    mode.add_argument("--check", action="store_true", help="fail on declaration drift (default)")
    mode.add_argument("--write", action="store_true", help="refresh identity after reviewing new evidence")
    mode.add_argument("--write-local-go-build", action="store_true", help="write a separate Go declaration for an attested local box build")
    parser.add_argument("--go-only", action="store_true", help="check Go reader/build admission after EC2 engine rebuilds")
    args = parser.parse_args(argv)
    target = args.declaration or args.root / DECLARATION
    try:
        if args.write_local_go_build and (args.declaration is None or target.resolve() == (args.root / DECLARATION).resolve()):
            raise ValueError("--write-local-go-build requires a separate --declaration output")
        source = args.root / DECLARATION if args.write_local_go_build else target
        declaration = json.loads(source.read_text(encoding="utf-8"))
        if args.write_local_go_build:
            declaration = local_go_declaration(args.root, declaration)
        if args.write:
            sources = engine_sources(args.root, go_only=args.go_only)
            # These limits were established by compiler/loader and shaded-JDT
            # probes. An identity refresh must not bless replacement readers.
            for name in ("go", "java"):
                if declaration["engine_sources"][name] != sources[name]:
                    raise ValueError(f"{name}: refresh measured evidence and source identity before --write")
            declaration["engine_sources"] = sources
            declaration["toolchains"]["typescript"]["max_supported"] = sources["typescript"]["resolved"]
            declaration["toolchains"]["typescript"]["compiler_options"] = compiler_options(args.root)
            declaration["toolchains"]["typescript"]["compiler_option_names"] = compiler_option_names(args.root)
            declaration["toolchains"]["dotnet"]["max_supported"] = sources["dotnet"]["target_framework"].removeprefix("net")
            declaration["toolchains"]["python"]["max_supported"] = sources["python"]["round_scan_interpreter"]
        problems = validate_declaration(declaration, args.root, go_only=args.go_only)
    except (OSError, ValueError, KeyError, TypeError, subprocess.SubprocessError) as exc:
        print(f"Toolchain declaration invalid: {exc}", file=sys.stderr)
        return 2
    if problems:
        for problem in problems:
            print(problem, file=sys.stderr)
        return 1
    if args.write or args.write_local_go_build:
        target.write_text(json.dumps(declaration, indent=2) + "\n", encoding="utf-8")
    print("Toolchain support declaration matches engine sources")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
