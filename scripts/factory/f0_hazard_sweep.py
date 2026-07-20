"""F0 Cython compiled-allowlist hazard sweep (Pre-Launch Final, Phase 3).

AST-based, GENERIC hazard-class report generator over the modules named in
``factory/compile_manifest.json``. It answers "what in this module could
behave differently once Cython-compiled?" and feeds the F0 GO / NO-GO
decision. It is INFORMATIONAL only — it never blocks, and it does NOT
hard-code the "five known sites"; every finding comes from a generic AST
predicate so a newly-introduced hazard is reported automatically.

Hazard classes (each finding is ``{module, hazard_type, lineno, snippet}``):

- ``concrete_container_annotation`` — a function parameter or return
  annotation uses a bare concrete builtin (``list``/``dict``/``set``/
  ``tuple``). Under a C-typed compiled signature a subclass passed at
  runtime can behave differently; review that the exact-type contract is
  acceptable.
- ``import_time_side_effect`` — a module-level statement that is not an
  import, a class/func def, a simple constant assignment, ``__all__`` or a
  dunder assignment — i.e. real work executed at import time (compiled
  module init runs it the same way, but import-time work is the classic
  Cython porting hazard).
- ``pickling_surface`` — a ``__reduce__``/``__getstate__``/``__setstate__``
  definition, or module-global mutable state (a module-level ``list``/
  ``dict``/``set`` literal bound to a name) that spawn-pickling could
  depend on.
- ``file_path_assumption`` — ``__file__`` / ``Path(__file__)`` use,
  ``importlib.resources`` / ``pkgutil.get_data``, or ``open(...)`` on a
  ``__file__``-relative path — all of which shift when ``__file__`` points
  at a ``.so`` in the package dir.

CLI::

    python -m scripts.factory.f0_hazard_sweep \
        --manifest factory/compile_manifest.json --json OUT.json
"""

from __future__ import annotations

import argparse
import ast
import json
import sys
from pathlib import Path
from typing import Any

_CONCRETE_BUILTINS = frozenset({"list", "dict", "set", "tuple"})
_PICKLE_HOOKS = frozenset({"__reduce__", "__getstate__", "__setstate__"})

HAZARD_TYPES = (
    "concrete_container_annotation",
    "import_time_side_effect",
    "pickling_surface",
    "file_path_assumption",
)

_SNIPPET_MAX = 200


# --------------------------------------------------------------------------- #
# small AST helpers
# --------------------------------------------------------------------------- #
def _dotted(node: ast.AST) -> str | None:
    """Return the dotted name of a ``Name``/``Attribute`` chain, else None."""
    if isinstance(node, ast.Name):
        return node.id
    if isinstance(node, ast.Attribute):
        base = _dotted(node.value)
        return f"{base}.{node.attr}" if base else None
    return None


def _is_dunder(name: str) -> bool:
    return len(name) > 4 and name.startswith("__") and name.endswith("__")


def _all_targets_dunder(targets: list[ast.expr]) -> bool:
    names = []
    for t in targets:
        if isinstance(t, ast.Name):
            names.append(t.id)
        else:
            return False
    return bool(names) and all(_is_dunder(n) or n == "__all__" for n in names)


def _is_simple_constant(node: ast.AST | None) -> bool:
    """True for constants / collection-of-constant literals / unary consts."""
    if node is None:
        return True
    if isinstance(node, ast.Constant):
        return True
    if isinstance(node, ast.UnaryOp):
        return _is_simple_constant(node.operand)
    if isinstance(node, (ast.Tuple, ast.List, ast.Set)):
        return all(_is_simple_constant(e) for e in node.elts)
    if isinstance(node, ast.Dict):
        return all(
            (k is None or _is_simple_constant(k)) and _is_simple_constant(v)
            for k, v in zip(node.keys, node.values)
        )
    return False


def _annotation_names(anno: ast.AST) -> set[str]:
    """All ``Name`` ids appearing anywhere inside an annotation subtree."""
    return {n.id for n in ast.walk(anno) if isinstance(n, ast.Name)}


def _iter_arg_annotations(fn: ast.FunctionDef | ast.AsyncFunctionDef):
    a = fn.args
    for arg in (*a.posonlyargs, *a.args, *a.kwonlyargs):
        if arg.annotation is not None:
            yield arg.annotation
    if a.vararg is not None and a.vararg.annotation is not None:
        yield a.vararg.annotation
    if a.kwarg is not None and a.kwarg.annotation is not None:
        yield a.kwarg.annotation
    if fn.returns is not None:
        yield fn.returns


# --------------------------------------------------------------------------- #
# detectors — each yields (hazard_type, lineno)
# --------------------------------------------------------------------------- #
def _detect_concrete_annotations(tree: ast.Module):
    for node in ast.walk(tree):
        if isinstance(node, (ast.FunctionDef, ast.AsyncFunctionDef)):
            for anno in _iter_arg_annotations(node):
                if _annotation_names(anno) & _CONCRETE_BUILTINS:
                    yield "concrete_container_annotation", anno.lineno


def _detect_import_time_side_effects(tree: ast.Module):
    allowed = (
        ast.Import,
        ast.ImportFrom,
        ast.ClassDef,
        ast.FunctionDef,
        ast.AsyncFunctionDef,
    )
    for i, stmt in enumerate(tree.body):
        if isinstance(stmt, allowed):
            continue
        if isinstance(stmt, ast.Expr) and isinstance(stmt.value, ast.Constant):
            # module docstring / bare string literal — no real work
            continue
        if isinstance(stmt, ast.Assign):
            if _all_targets_dunder(stmt.targets) or _is_simple_constant(stmt.value):
                continue
        if isinstance(stmt, ast.AnnAssign):
            tgt = [stmt.target]
            if _all_targets_dunder(tgt) or _is_simple_constant(stmt.value):
                continue
        # anything else at module scope is real import-time work
        yield "import_time_side_effect", stmt.lineno


def _detect_pickling_surface(tree: ast.Module):
    # pickle hook method/function definitions
    for node in ast.walk(tree):
        if isinstance(node, (ast.FunctionDef, ast.AsyncFunctionDef)):
            if node.name in _PICKLE_HOOKS:
                yield "pickling_surface", node.lineno
    # module-global mutable literal state
    for stmt in tree.body:
        value = None
        if isinstance(stmt, ast.Assign):
            value = stmt.value
        elif isinstance(stmt, ast.AnnAssign):
            value = stmt.value
        if isinstance(value, (ast.List, ast.Dict, ast.Set)):
            yield "pickling_surface", stmt.lineno


def _subtree_has_file_dunder(node: ast.AST) -> bool:
    return any(
        isinstance(n, ast.Name) and n.id == "__file__" for n in ast.walk(node)
    )


def _detect_file_path_assumptions(tree: ast.Module):
    for node in ast.walk(tree):
        # __file__ (covers Path(__file__), __file__-relative paths)
        if isinstance(node, ast.Name) and node.id == "__file__":
            yield "file_path_assumption", node.lineno
            continue
        # importlib.resources.* attribute access
        if isinstance(node, ast.Attribute):
            dotted = _dotted(node) or ""
            if "importlib.resources" in dotted:
                yield "file_path_assumption", node.lineno
                continue
        # import importlib.resources / from importlib.resources import ...
        if isinstance(node, ast.Import):
            for alias in node.names:
                if alias.name == "importlib.resources" or alias.name.startswith(
                    "importlib.resources."
                ):
                    yield "file_path_assumption", node.lineno
        if isinstance(node, ast.ImportFrom):
            mod = node.module or ""
            if mod == "importlib.resources" or mod.startswith("importlib.resources."):
                yield "file_path_assumption", node.lineno
            elif mod == "importlib" and any(a.name == "resources" for a in node.names):
                yield "file_path_assumption", node.lineno
            elif mod == "pkgutil" and any(a.name == "get_data" for a in node.names):
                yield "file_path_assumption", node.lineno
        # pkgutil.get_data(...) and open(__file__-relative)
        if isinstance(node, ast.Call):
            func_dotted = _dotted(node.func) or ""
            if func_dotted.endswith("pkgutil.get_data") or func_dotted == (
                "pkgutil.get_data"
            ):
                yield "file_path_assumption", node.lineno
            if (
                isinstance(node.func, ast.Name)
                and node.func.id == "open"
                and any(_subtree_has_file_dunder(a) for a in node.args)
            ):
                yield "file_path_assumption", node.lineno


_DETECTORS = (
    _detect_concrete_annotations,
    _detect_import_time_side_effects,
    _detect_pickling_surface,
    _detect_file_path_assumptions,
)


# --------------------------------------------------------------------------- #
# public API
# --------------------------------------------------------------------------- #
def sweep_source(module: str, source: str) -> list[dict[str, Any]]:
    """Run every detector over ``source`` and return deduped hazard records."""
    tree = ast.parse(source)
    lines = source.splitlines()
    seen: set[tuple[str, int]] = set()
    out: list[dict[str, Any]] = []
    for detector in _DETECTORS:
        for hazard_type, lineno in detector(tree):
            key = (hazard_type, lineno)
            if key in seen:
                continue
            seen.add(key)
            snippet = ""
            if 1 <= lineno <= len(lines):
                snippet = lines[lineno - 1].strip()[:_SNIPPET_MAX]
            out.append(
                {
                    "module": module,
                    "hazard_type": hazard_type,
                    "lineno": lineno,
                    "snippet": snippet,
                }
            )
    out.sort(key=lambda r: (r["hazard_type"], r["lineno"]))
    return out


def sweep_file(module: str, path: Path) -> list[dict[str, Any]]:
    return sweep_source(module, path.read_text(encoding="utf-8"))


def _resolve_source(path_str: str, manifest_path: Path) -> Path:
    repo_root = manifest_path.resolve().parent.parent
    for cand in (Path(path_str), Path.cwd() / path_str, repo_root / path_str):
        if cand.is_file():
            return cand
    raise FileNotFoundError(
        f"manifest source not found: {path_str} "
        f"(tried cwd={Path.cwd()} and repo_root={repo_root})"
    )


def run_sweep(manifest_path: Path) -> dict[str, Any]:
    data = json.loads(manifest_path.read_text(encoding="utf-8"))
    hazards: list[dict[str, Any]] = []
    modules: list[str] = []
    for entry in data["compiled_modules"]:
        module = entry["module"]
        source = _resolve_source(entry["path"], manifest_path)
        modules.append(module)
        hazards.extend(sweep_file(module, source))

    summary: dict[str, dict[str, int]] = {}
    totals: dict[str, int] = dict.fromkeys(HAZARD_TYPES, 0)
    for rec in hazards:
        mod = rec["module"]
        htype = rec["hazard_type"]
        summary.setdefault(mod, dict.fromkeys(HAZARD_TYPES, 0))
        summary[mod][htype] += 1
        totals[htype] += 1

    return {
        "manifest": str(manifest_path),
        "modules": modules,
        "hazards": hazards,
        "summary": summary,
        "totals": totals,
    }


def _print_summary(report: dict[str, Any], stream=sys.stderr) -> None:
    print("[f0-hazard-sweep] per-module hazard counts:", file=stream)
    for module in report["modules"]:
        counts = report["summary"].get(module, dict.fromkeys(HAZARD_TYPES, 0))
        pretty = " ".join(f"{h}={counts.get(h, 0)}" for h in HAZARD_TYPES)
        print(f"  {module}: {pretty}", file=stream)
    tot = report["totals"]
    print(
        "[f0-hazard-sweep] totals: "
        + " ".join(f"{h}={tot.get(h, 0)}" for h in HAZARD_TYPES)
        + f"  (records={len(report['hazards'])})",
        file=stream,
    )


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(
        prog="f0_hazard_sweep",
        description="AST-based Cython compiled-allowlist hazard sweep (F0 gate).",
    )
    parser.add_argument(
        "--manifest",
        required=True,
        type=Path,
        help="path to factory/compile_manifest.json",
    )
    parser.add_argument(
        "--json",
        dest="json_out",
        type=Path,
        default=None,
        help="write the full JSON report here (defaults to stdout)",
    )
    args = parser.parse_args(argv)

    report = run_sweep(args.manifest)
    payload = json.dumps(report, indent=2, ensure_ascii=False)
    if args.json_out is not None:
        args.json_out.write_text(payload + "\n", encoding="utf-8")
    else:
        print(payload)
    _print_summary(report)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
