#!/usr/bin/env python3
"""AST predicate sweep: pydantic BaseModel-DEFINING modules on the F0 surface.

Walks the counted full-surface manifest (``FULL_SURFACE_MANIFEST.json``,
schema ``compiled_modules[].module/.path/.sha256``) and reports every module
that DEFINES a class inheriting from ``pydantic.BaseModel`` — directly, or
transitively through base classes defined/imported WITHIN the surface
(two-pass fixpoint over surface-internal bases, following ``from X import Y``
re-export chains).

This is the derivation tool for the ``pydantic-basemodel-module`` predicate in
``factory/compile_policy.json`` (DEC-F0-001): pydantic's
``inspect_namespace`` (``pydantic/_internal/_model_construction.py``) exempts
only ``types.FunctionType`` (plus property/classmethod/staticmethod/
PydanticDescriptorProxy/...) — a Cython-compiled model class body turns plain
methods into ``cyfunction`` objects, which (a) raise ``PydanticUserError:
A non-annotated attribute was detected`` (proven: v2 counted run,
``model_post_init`` on compiled ``metricguard.models.finding``) and (b) for
single-underscore helper methods would be silently captured as
``ModelPrivateAttr`` and DELETED from the class namespace. Modules matching
this predicate are excluded from compilation and ship interpreted.

Membership is DEFINITIONAL (defines a pydantic model class), not empirical
(fails at import) — a model module whose classes happen to have no plain
methods today is still one engine edit away from the failure class, and
pydantic's namespace rewriting under non-FunctionType attributes is
undocumented behavior we refuse to depend on.

Notes:
- Re-export-only modules (e.g. ``metricguard/models/__init__.py``) define no
  classes and are NOT flagged; imports are followed THROUGH them.
- String-literal mentions (e.g. a source-shape gate checking for
  ``"class X(BaseModel)"`` in scanned-customer code) never match — this is an
  AST sweep, not a grep.
- Usage::

    python scripts/factory/f0_pydantic_module_sweep.py \
        --manifest <evidence>/FULL_SURFACE_MANIFEST.json \
        --worktree /Users/yossi/f0-counted/wt-<sha> \
        --json <evidence>/PYDANTIC_MODULE_SWEEP.json

Proof/derivation harness only — never wired into packaging.
"""

from __future__ import annotations

import argparse
import ast
import hashlib
import json
import sys
from datetime import UTC, datetime
from pathlib import Path
from typing import Any

TOOL_VERSION = "f0-pydantic-module-sweep/1.0.0 (2026-07-20)"

# pydantic symbols whose subclasses are pydantic models. RootModel subclasses
# BaseModel inside pydantic; both spellings are terminal here.
PYDANTIC_MODEL_SYMBOLS = frozenset({"BaseModel", "RootModel"})
PYDANTIC_MODULES = frozenset({"pydantic", "pydantic.main", "pydantic.root_model"})

_PYDANTIC = "PYDANTIC"


class ModuleInfo:
    """Per-module AST facts needed for base-class resolution."""

    def __init__(self, module: str, path: str) -> None:
        self.module = module
        self.path = path
        # local name -> terminal pydantic model symbol ("BaseModel"/"RootModel")
        self.pydantic_aliases: dict[str, str] = {}
        # local name -> dotted module it aliases ("import pydantic as p" → p)
        self.module_aliases: dict[str, str] = {}
        # local name -> (source_module_dotted, symbol_name) from `from X import Y [as Z]`
        self.symbol_imports: dict[str, tuple[str, str]] = {}
        # absolute dotted modules imported via plain `import a.b.c`
        self.plain_imports: set[str] = set()
        # class name -> list of stringified base exprs (all ClassDef nodes, incl. nested)
        self.classes: dict[str, list[str]] = {}
        # class name -> lineno (evidence)
        self.class_lines: dict[str, int] = {}
        self.parse_error: str | None = None

    @property
    def package(self) -> str:
        """Dotted package containing this module (for relative-import resolution)."""
        if self.module.endswith(".__init__"):
            return self.module[: -len(".__init__")]
        return self.module.rsplit(".", 1)[0] if "." in self.module else ""


def _dotted(node: ast.expr) -> str | None:
    """Stringify a Name/Attribute (optionally Subscript-wrapped) base expr."""
    if isinstance(node, ast.Subscript):  # Generic[...] style
        return _dotted(node.value)
    if isinstance(node, ast.Name):
        return node.id
    if isinstance(node, ast.Attribute):
        prefix = _dotted(node.value)
        return f"{prefix}.{node.attr}" if prefix else None
    return None


def _resolve_relative(info: ModuleInfo, level: int, module: str | None) -> str:
    """Resolve a `from .[.[...]]X import Y` source module to an absolute dotted path."""
    if level == 0:
        return module or ""
    base_parts = info.package.split(".") if info.package else []
    # level=1 → current package; each extra level strips one component.
    strip = level - 1
    kept = base_parts[: len(base_parts) - strip] if strip else base_parts
    parts = list(kept)
    if module:
        parts.extend(module.split("."))
    return ".".join(parts)


def parse_module(worktree: Path, module: str, path: str) -> ModuleInfo:
    info = ModuleInfo(module, path)
    try:
        src = (worktree / path).read_text(encoding="utf-8")
        tree = ast.parse(src, filename=path)
    except (OSError, SyntaxError, ValueError) as exc:
        info.parse_error = f"{type(exc).__name__}: {exc}"
        return info

    for node in ast.walk(tree):
        if isinstance(node, ast.Import):
            for alias in node.names:
                name = alias.name
                asname = alias.asname or name.split(".")[0]
                info.plain_imports.add(name)
                if alias.asname:
                    info.module_aliases[asname] = name
                elif "." not in name:
                    info.module_aliases[asname] = name
        elif isinstance(node, ast.ImportFrom):
            src_mod = _resolve_relative(info, node.level, node.module)
            for alias in node.names:
                if alias.name == "*":
                    continue  # no star-imports on this surface; over-approx skip
                local = alias.asname or alias.name
                if src_mod in PYDANTIC_MODULES and alias.name in PYDANTIC_MODEL_SYMBOLS:
                    info.pydantic_aliases[local] = alias.name
                else:
                    info.symbol_imports[local] = (src_mod, alias.name)
        elif isinstance(node, ast.ClassDef):
            bases = [b for b in (_dotted(base) for base in node.bases) if b]
            info.classes[node.name] = bases
            info.class_lines[node.name] = node.lineno
    return info


class Sweep:
    """Two-pass resolution: pass 1 parses every manifest module; pass 2 runs a
    fixpoint marking classes whose base chain terminates at pydantic
    BaseModel/RootModel, following surface-internal imports and re-exports."""

    def __init__(self, infos: dict[str, ModuleInfo]) -> None:
        self.infos = infos  # dotted module -> ModuleInfo
        # import-name view: "metricguard.models" → ModuleInfo of models/__init__
        self.by_import_name: dict[str, ModuleInfo] = {}
        for mod, inf in infos.items():
            self.by_import_name[mod] = inf
            if mod.endswith(".__init__"):
                self.by_import_name[mod[: -len(".__init__")]] = inf
        self.pydantic_classes: set[tuple[str, str]] = set()  # (module, class)
        self.evidence: dict[tuple[str, str], str] = {}

    def _lookup_module(self, dotted: str) -> ModuleInfo | None:
        return self.by_import_name.get(dotted)

    def resolve_symbol(
        self, info: ModuleInfo, name: str, seen: set[tuple[str, str]]
    ) -> str | tuple[str, str] | None:
        """Resolve a (possibly dotted) name in `info` to _PYDANTIC, a surface
        class key (module, class), or None (external/unresolved)."""
        key = (info.module, name)
        if key in seen:
            return None
        seen.add(key)

        if "." not in name:
            if name in info.pydantic_aliases:
                return _PYDANTIC
            if name in info.classes:
                return (info.module, name)
            if name in info.symbol_imports:
                src_mod, symbol = info.symbol_imports[name]
                if src_mod in PYDANTIC_MODULES and symbol in PYDANTIC_MODEL_SYMBOLS:
                    return _PYDANTIC
                target = self._lookup_module(src_mod)
                if target is not None:
                    return self.resolve_symbol(target, symbol, seen)
                # `from metricguard.models import finding`-style: symbol may be
                # a SUBMODULE, handled at the dotted branch via module aliasing.
                sub = self._lookup_module(f"{src_mod}.{symbol}")
                if sub is not None:
                    return None  # a module object, not a class
            return None

        head, _, rest = name.partition(".")
        # pydantic.BaseModel / p.BaseModel / pydantic.main.BaseModel
        if head in info.module_aliases:
            target_mod = info.module_aliases[head]
            full = f"{target_mod}.{rest}"
            mod_part, _, cls_part = full.rpartition(".")
            if mod_part in PYDANTIC_MODULES and cls_part in PYDANTIC_MODEL_SYMBOLS:
                return _PYDANTIC
            target = self._lookup_module(mod_part)
            if target is not None:
                return self.resolve_symbol(target, cls_part, seen)
            return None
        # `from metricguard.models import finding` then `finding.Finding`
        if head in info.symbol_imports:
            src_mod, symbol = info.symbol_imports[head]
            target = self._lookup_module(f"{src_mod}.{symbol}")
            if target is not None:
                return self.resolve_symbol(target, rest, seen)
            return None
        # Fully-dotted absolute reference via plain `import a.b.c`
        mod_part, _, cls_part = name.rpartition(".")
        if mod_part in PYDANTIC_MODULES and cls_part in PYDANTIC_MODEL_SYMBOLS:
            return _PYDANTIC
        target = self._lookup_module(mod_part)
        if target is not None and any(
            name.startswith(p) or p.startswith(mod_part) for p in info.plain_imports
        ):
            return self.resolve_symbol(target, cls_part, seen)
        return None

    def run(self) -> None:
        changed = True
        while changed:
            changed = False
            for mod, info in self.infos.items():
                for cls, bases in info.classes.items():
                    if (mod, cls) in self.pydantic_classes:
                        continue
                    for base in bases:
                        result = self.resolve_symbol(info, base, set())
                        if result == _PYDANTIC:
                            self.pydantic_classes.add((mod, cls))
                            self.evidence[(mod, cls)] = f"base `{base}` → pydantic"
                            changed = True
                            break
                        if (
                            isinstance(result, tuple)
                            and result in self.pydantic_classes
                        ):
                            self.pydantic_classes.add((mod, cls))
                            self.evidence[(mod, cls)] = (
                                f"base `{base}` → surface class "
                                f"{result[0]}:{result[1]} (pydantic model)"
                            )
                            changed = True
                            break


def main(argv: list[str] | None = None) -> int:
    p = argparse.ArgumentParser(
        prog="f0_pydantic_module_sweep",
        description="AST sweep: manifest modules DEFINING pydantic BaseModel "
                    "subclasses (directly or transitively within the surface).",
    )
    p.add_argument("--manifest", required=True, type=Path,
                   help="FULL_SURFACE_MANIFEST.json (compiled_modules[].module/.path)")
    p.add_argument("--worktree", required=True, type=Path,
                   help="pinned worktree root the manifest paths resolve against")
    p.add_argument("--json", required=True, type=Path,
                   help="output JSON path (evidence artifact)")
    args = p.parse_args(argv)

    manifest_bytes = args.manifest.read_bytes()
    manifest = json.loads(manifest_bytes)
    entries = manifest["compiled_modules"]

    infos: dict[str, ModuleInfo] = {}
    for entry in entries:
        infos[entry["module"]] = parse_module(
            args.worktree, entry["module"], entry["path"]
        )

    parse_errors = {
        m: i.parse_error for m, i in infos.items() if i.parse_error
    }

    sweep = Sweep(infos)
    sweep.run()

    flagged_modules: dict[str, list[dict[str, Any]]] = {}
    for (mod, cls) in sorted(sweep.pydantic_classes):
        flagged_modules.setdefault(mod, []).append(
            {
                "class": cls,
                "line": infos[mod].class_lines.get(cls),
                "evidence": sweep.evidence[(mod, cls)],
            }
        )

    path_by_module = {e["module"]: e["path"] for e in entries}
    lines_by_module = {e["module"]: e.get("lines") for e in entries}
    resolved = sorted(flagged_modules)

    out = {
        "tool": TOOL_VERSION,
        "generated_utc": datetime.now(UTC).isoformat(timespec="seconds"),
        "predicate_id": "pydantic-basemodel-module",
        "predicate": (
            "module DEFINES >=1 class inheriting (directly, or transitively "
            "through surface-internal bases/re-exports) from pydantic "
            "BaseModel/RootModel — AST-resolved, two-pass fixpoint; "
            "re-export-only modules do not match"
        ),
        "manifest": str(args.manifest),
        "manifest_sha256": hashlib.sha256(manifest_bytes).hexdigest(),
        "pinned_sha": manifest.get("pinned_sha"),
        "worktree": str(args.worktree),
        "modules_scanned": len(entries),
        "classes_scanned": sum(len(i.classes) for i in infos.values()),
        "parse_errors": parse_errors,
        "resolved_modules": resolved,
        "resolved_module_paths": [path_by_module[m] for m in resolved],
        "detail": [
            {
                "module": m,
                "path": path_by_module[m],
                "lines": lines_by_module[m],
                "pydantic_model_classes": flagged_modules[m],
            }
            for m in resolved
        ],
    }
    args.json.parent.mkdir(parents=True, exist_ok=True)
    args.json.write_text(json.dumps(out, indent=1) + "\n", encoding="utf-8")

    print(f"[pydantic-sweep] {len(entries)} modules scanned, "
          f"{out['classes_scanned']} classes; "
          f"{len(resolved)} module(s) DEFINE pydantic models:")
    for m in resolved:
        classes = ", ".join(c["class"] for c in flagged_modules[m])
        print(f"[pydantic-sweep]   {m}  ({path_by_module[m]}): {classes}")
    if parse_errors:
        print(f"[pydantic-sweep] WARNING: {len(parse_errors)} parse errors: "
              f"{sorted(parse_errors)}")
        return 1
    print(f"[pydantic-sweep] output: {args.json}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
