#!/usr/bin/env python3
"""Bind the reviewed toolchain frontier to the engine's version-bearing inputs.

``--check`` is deliberately offline. ``--write`` refreshes source identity and
mechanically derivable limits; it never infers a Go export-format compatibility
grant from an x/tools release number. Re-run the compiler/loader probe before
raising that reviewed limit.
"""

from __future__ import annotations

import argparse
import hashlib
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
GO_BINARY = Path("metricguard/scanners/deep_scan/go/analyzer/mg-go-ssa")
CS_PROJ = Path("metricguard/scanners/deep_scan/csharp/MgCsSsa.csproj")
TS_DIR = Path("metricguard/scanners/deep_scan/typescript")
JAVA_DIR = Path("metricguard/scanners/deep_scan/java")


def _text(root: Path, relative: Path) -> str:
    return (root / relative).read_text(encoding="utf-8")


def _sha256(root: Path, relative: Path) -> str:
    return hashlib.sha256((root / relative).read_bytes()).hexdigest()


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


def engine_sources(root: Path = ROOT) -> dict:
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
    binary_tools = re.search(r"\bdep\s+golang.org/x/tools\s+(\S+)", binary_metadata)
    if not binary_compiler or not binary_tools:
        raise ValueError("Go analyzer binary has no observable compiler/x/tools build metadata")
    cs = _text(root, CS_PROJ)
    cs_framework = _cs_target_framework(root, cs)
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
            "binary_sha256": _sha256(root, GO_BINARY),
            "binary_compiler": binary_compiler.group(1),
            "binary_x_tools": binary_tools.group(1),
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


def validate_declaration(declaration: dict, root: Path = ROOT) -> list[str]:
    """Return all binding failures; unknown/missing fields cannot pass."""
    problems = []
    if declaration.get("schema_version") != 1:
        problems.append("unsupported declaration schema_version")
    actual = engine_sources(root)
    problems.extend(_cs_factory_problems(root))
    if actual["go"]["binary_x_tools"] != actual["go"]["x_tools"]:
        problems.append("go: analyzer binary x/tools differs from source manifest; rebuild and re-probe")
    go_frontier = declaration.get("toolchains", {}).get("go", {}).get("max_supported")
    if not isinstance(go_frontier, str) or not re.fullmatch(r"\d+(?:\.\d+){1,2}", go_frontier):
        problems.append("go: supported frontier must be a numeric compiler version")
    elif tuple(map(int, actual["go"]["deployment_compiler"].split("."))) > tuple(map(int, go_frontier.split("."))):
        problems.append("go: round bootstrap compiler exceeds the verified reader frontier")
    for name, value in actual.items():
        if declaration.get("engine_sources", {}).get(name) != value:
            problems.append(f"{name}: engine source identity changed; re-probe and refresh declaration")
        if not declaration.get("toolchains", {}).get(name, {}).get("max_supported"):
            problems.append(f"{name}: missing supported frontier")
    bundled = root / TS_DIR / "node_modules/typescript/package.json"
    if bundled.exists():
        bundled_version = json.loads(bundled.read_text(encoding="utf-8"))["version"]
        if bundled_version != actual["typescript"]["resolved"]:
            problems.append("typescript: installed bundle differs from package-lock.json")
        if declaration.get("toolchains", {}).get("typescript", {}).get("compiler_options") != compiler_options(root):
            problems.append("typescript: accepted compiler options changed; re-probe and refresh declaration")
        if declaration.get("toolchains", {}).get("typescript", {}).get("compiler_option_names") != compiler_option_names(root):
            problems.append("typescript: accepted compiler option names changed; re-probe and refresh declaration")
    return problems


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--root", type=Path, default=ROOT)
    parser.add_argument("--declaration", type=Path)
    mode = parser.add_mutually_exclusive_group()
    mode.add_argument("--check", action="store_true", help="fail on declaration drift (default)")
    mode.add_argument("--write", action="store_true", help="refresh identity after reviewing new evidence")
    args = parser.parse_args(argv)
    target = args.declaration or args.root / DECLARATION
    try:
        declaration = json.loads(target.read_text(encoding="utf-8"))
        if args.write:
            sources = engine_sources(args.root)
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
        problems = validate_declaration(declaration, args.root)
    except (OSError, ValueError, KeyError, TypeError, subprocess.SubprocessError) as exc:
        print(f"Toolchain declaration invalid: {exc}", file=sys.stderr)
        return 2
    if problems:
        for problem in problems:
            print(problem, file=sys.stderr)
        return 1
    if args.write:
        target.write_text(json.dumps(declaration, indent=2) + "\n", encoding="utf-8")
    print("Toolchain support declaration matches engine sources")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
