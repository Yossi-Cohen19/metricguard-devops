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
        --cs-ssa-binary metricguard/scanners/deep_scan/csharp/bin/Release/net10.0/osx-arm64/publish/mg-cs-ssa \\
        --platform-tag macosx_15_0_arm64 \\
        --engine-sha 4801ac2fe7a7c9ab1fa784021068b1314f677845 \\
        --out-dir dist/f4
"""
from __future__ import annotations

import argparse
import csv
import fnmatch
import hashlib
import json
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
from pathlib import Path

REPO_ROOT = Path(__file__).resolve().parents[2]

# Modules that DEC-F0-001 ships INTERPRETED (plain .py, never compiled) —
# used only as an informational cross-check against factory/compile_policy.json;
# the real source of truth is whatever the lib-dir actually contains.
_DEC_F0_001_INTERPRETED = {
    "metricguard/core/config.py",
    "metricguard/core/customer_scoped_policy.py",
    "metricguard/core/policy.py",
    "metricguard/models/finding.py",
}


def _die(msg: str) -> None:
    print(f"[wheel-assemble] FATAL: {msg}", file=sys.stderr)
    raise SystemExit(2)


def _sha256_hex(data: bytes) -> str:
    return hashlib.sha256(data).hexdigest()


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
    rulepack: Path | None = None
    no_strip: bool = False


def _validate_lib_dir(lib_dir: Path) -> tuple[int, int]:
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
    stray_py = [
        p for p in py_files
        if p.relative_to(lib_dir).as_posix() not in _DEC_F0_001_INTERPRETED
    ]
    if stray_py:
        _die(
            "lib-dir has .py source outside the DEC-F0-001 interpreted-by-policy "
            f"allowlist (THIN_PUBLIC violation): {[str(p) for p in stray_py[:10]]}"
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
        # Portable JVM SSA payload (the jar IS the artifact, not a build input).
        "scanners/deep_scan/java/mg-java-ssa.jar",
        # TS bridge runtime config — mg-ts-taint.js require()s these at scan time.
        "scanners/deep_scan/typescript/package.json",
        "scanners/deep_scan/typescript/package-lock.json",
        "scanners/deep_scan/typescript/tsconfig.json",
    }
    # DEC-F0-001 interpreted-by-policy modules ship as plain .py by decision.
    | {p.split("metricguard/", 1)[1] for p in _DEC_F0_001_INTERPRETED}
)
# The checked-in *.js ARE the TS bridge's release form (generated from the
# sibling *.ts, which is the build input and does not ship).
_STAGE_KEEP_GLOBS = ("scanners/deep_scan/typescript/*.js",)


def _should_stage(rel: str) -> bool:
    """True when a package-relative path belongs in the protected wheel."""
    name = rel.rsplit("/", 1)[-1]
    if name.endswith(_STAGE_KEEP_SUFFIXES) or name in _STAGE_KEEP_NAMES:
        return True
    if rel in _STAGE_KEEP_RELPATHS:
        return True
    return any(fnmatch.fnmatch(rel, pat) for pat in _STAGE_KEEP_GLOBS)


def _stage_rulepack(plan: AssemblyPlan, staging: Path) -> dict[str, object]:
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
    rules_dir.mkdir(parents=True, exist_ok=True)
    dest = rules_dir / plan.rulepack.name
    shutil.copy2(plan.rulepack, dest)
    data = dest.read_bytes()
    return {
        "pack": dest.relative_to(staging).as_posix(),
        "pack_sha256": _sha256_hex(data),
        "pack_size_bytes": len(data),
        "removed_plaintext_rules": removed,
    }


def stage_tree(plan: AssemblyPlan, staging: Path) -> dict[str, object]:
    pkg_src = plan.lib_dir / "metricguard"
    pkg_dst = staging / "metricguard"
    # Deny-by-default: copy ONLY what `_should_stage` admits. This also covers
    # what the old ignore-list handled — __pycache__/*.pyc (interpreter-local
    # build residue), .DS_Store (Finder litter), and node_modules (the ~80 MB TS
    # runtime the D3.3 contract excludes from every wheel shape) — none of which
    # can match the allowlist.
    excluded: list[str] = []
    for src in sorted(pkg_src.rglob("*")):
        if src.is_dir() or src.is_symlink() and not src.exists():
            continue
        rel = src.relative_to(pkg_src).as_posix()
        if "__pycache__" in rel.split("/") or "node_modules" in rel.split("/"):
            continue
        if not _should_stage(rel):
            excluded.append(rel)
            continue
        dest = pkg_dst / rel
        dest.parent.mkdir(parents=True, exist_ok=True)
        shutil.copy2(src, dest)   # follows the overlay's symlinks by design
    pkg_dst.mkdir(parents=True, exist_ok=True)

    def _stage_binary(src: Path, rel_dest: str) -> None:
        dest = pkg_dst / rel_dest
        dest.parent.mkdir(parents=True, exist_ok=True)
        shutil.copy2(src, dest)
        mode = dest.stat().st_mode
        dest.chmod(mode | stat.S_IEXEC | stat.S_IXGRP | stat.S_IXOTH)

    if plan.go_ssa_binary is not None:
        _stage_binary(plan.go_ssa_binary, "scanners/deep_scan/go/analyzer/mg-go-ssa")
    if plan.cs_ssa_binary is not None:
        _stage_binary(plan.cs_ssa_binary, "scanners/deep_scan/csharp/mg-cs-ssa")

    strip_record = _strip_debug_symbols(plan, pkg_dst)
    rulepack_record = _stage_rulepack(plan, staging)
    return {
        **rulepack_record,
        "strip": strip_record,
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
    tool = shutil.which("strip")
    if tool is None:
        # Fail closed: silently shipping unstripped modules would leak the
        # build host, and the whole point is that this is not optional.
        _die("`strip` not found on PATH — refusing to assemble a wheel whose "
             "compiled modules would carry build-host debug paths "
             "(pass --no-strip to override deliberately)")
    targets = sorted(pkg_dst.rglob("*.abi3.so"))
    if not targets:
        return {"stripped": False, "reason": "no .abi3.so in the staged tree"}
    before = sum(p.stat().st_size for p in targets)
    proc = subprocess.run(
        [tool, "-S", "-x", *[str(p) for p in targets]],
        capture_output=True, text=True, check=False,
    )
    if proc.returncode != 0:
        _die(f"strip failed rc={proc.returncode}: {proc.stderr.strip()[:2000]}")
    after = sum(p.stat().st_size for p in targets)
    return {
        "stripped": True,
        "tool": tool,
        "modules": len(targets),
        "bytes_before": before,
        "bytes_after": after,
        "bytes_saved": before - after,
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
    (dist_info / "WHEEL").write_text(
        "Wheel-Version: 1.0\n"
        "Generator: metricguard-wheel-assemble (F4 rehearsal)\n"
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


def main() -> int:
    p = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    p.add_argument("--lib-dir", type=Path, required=True, help="f0_counted_run.py v<ver>/lib output tree")
    p.add_argument("--go-ssa-binary", type=Path, default=None)
    p.add_argument("--cs-ssa-binary", type=Path, default=None)
    p.add_argument("--python-tag", default="cp311")
    p.add_argument("--abi-tag", default="abi3")
    p.add_argument("--platform-tag", required=True, help="e.g. macosx_15_0_arm64, manylinux_2_28_x86_64")
    p.add_argument("--engine-sha", required=True, help="pinned engine commit the lib-dir was compiled from")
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
    args = p.parse_args()

    lib_dir = args.lib_dir.resolve()
    so_count, py_count = _validate_lib_dir(lib_dir)
    total = so_count + py_count
    if total != args.expect_module_count:
        _die(
            f"lib-dir module count {total} (so={so_count} py={py_count}) != "
            f"--expect-module-count {args.expect_module_count}"
        )

    for label, path in (("--go-ssa-binary", args.go_ssa_binary), ("--cs-ssa-binary", args.cs_ssa_binary)):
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
        rulepack=args.rulepack.resolve() if args.rulepack else None,
        no_strip=bool(args.no_strip),
    )
    if plan.rulepack is not None and not plan.rulepack.is_file():
        _die(f"--rulepack does not exist: {plan.rulepack}")

    with tempfile.TemporaryDirectory(prefix="mg-wheel-assemble-") as tmp:
        staging = Path(tmp) / "staging"
        staging.mkdir()
        rulepack_record = stage_tree(plan, staging)
        dist_info = write_dist_info(plan, staging, meta)
        write_record(staging, dist_info)
        wheel_path = build_wheel_zip(plan, staging)

    wheel_bytes = wheel_path.read_bytes()
    record = {
        "wheel": str(wheel_path),
        "wheel_sha256": _sha256_hex(wheel_bytes),
        "wheel_size_bytes": len(wheel_bytes),
        "engine_sha": plan.engine_sha,
        "lib_dir": str(lib_dir),
        "so_count": so_count,
        "interpreted_py_count": py_count,
        "go_ssa_binary": str(plan.go_ssa_binary) if plan.go_ssa_binary else None,
        "cs_ssa_binary": str(plan.cs_ssa_binary) if plan.cs_ssa_binary else None,
        "tag": f"{plan.python_tag}-{plan.abi_tag}-{plan.platform_tag}",
        "name": plan.name,
        "version": plan.version,
        "rulepack": rulepack_record,
    }
    print(json.dumps(record, indent=1))
    if args.evidence_json:
        args.evidence_json.parent.mkdir(parents=True, exist_ok=True)
        args.evidence_json.write_text(json.dumps(record, indent=1) + "\n", encoding="utf-8")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
