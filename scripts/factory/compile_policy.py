"""Strict compile-policy loading shared by release-factory gates.

The compile policy is part of the protected-artifact boundary: every module it
names ships as interpreted Python while all other engine modules must be
compiled.  Consumers therefore need one fail-closed parser, rather than local
best-effort interpretations of ``factory/compile_policy.json``.
"""

from __future__ import annotations

import hashlib
import json
import re
from dataclasses import dataclass
from pathlib import Path
from typing import Any

_SAFE_MODULE_RE = re.compile(
    r"^metricguard(?:\.[A-Za-z_][A-Za-z0-9_]*)+$"
)


class CompilePolicyError(ValueError):
    """Raised when a compile policy cannot safely drive artifact assembly."""


@dataclass(frozen=True)
class CompilePolicy:
    """Validated, immutable compile-policy identity and resolved allowlist."""

    path: Path
    sha256: str
    version: int
    date: str
    decision_ref: str
    predicate_ids: tuple[str, ...]
    module_names: tuple[str, ...]
    module_paths: tuple[str, ...]
    module_predicates: tuple[tuple[str, str], ...]

    @property
    def interpreted_paths(self) -> frozenset[str]:
        """Normalized full paths sanctioned to ship as interpreted Python."""

        return frozenset(self.module_paths)

    @property
    def package_relative_paths(self) -> frozenset[str]:
        """Policy paths relative to the ``metricguard/`` package directory."""

        return frozenset(path.removeprefix("metricguard/") for path in self.module_paths)

    def evidence_record(self) -> dict[str, Any]:
        """Stable JSON-safe identity for build receipts."""

        return {
            "path": str(self.path),
            "sha256": self.sha256,
            "version": self.version,
            "date": self.date,
            "decision_ref": self.decision_ref,
            "predicate_ids": list(self.predicate_ids),
            "module_names": list(self.module_names),
            "module_paths": list(self.module_paths),
            "module_predicates": dict(self.module_predicates),
        }


def _nonempty_string(obj: dict[str, Any], key: str, context: str) -> str:
    value = obj.get(key)
    if not isinstance(value, str) or not value.strip():
        raise CompilePolicyError(f"{context}: {key} must be a nonempty string")
    if value != value.strip():
        raise CompilePolicyError(f"{context}: {key} must not have surrounding whitespace")
    return value


def _object_without_duplicate_keys(pairs: list[tuple[str, Any]]) -> dict[str, Any]:
    """Build a JSON object while rejecting last-key-wins ambiguity."""

    obj: dict[str, Any] = {}
    for key, value in pairs:
        if key in obj:
            raise CompilePolicyError(f"duplicate JSON key {key!r}")
        obj[key] = value
    return obj


def load_compile_policy(path: Path | str) -> CompilePolicy:
    """Load and strictly validate a compile-policy JSON document.

    Validation deliberately rejects ambiguous or merely truthy values.  In
    particular, modules must be unique safe dotted names rooted at
    ``metricguard``; paths and glob syntax are never accepted as policy input.
    """

    policy_path = Path(path).resolve()
    try:
        raw_bytes = policy_path.read_bytes()
    except OSError as exc:
        raise CompilePolicyError(f"compile policy {policy_path}: unreadable ({exc})") from exc
    try:
        raw = json.loads(raw_bytes, object_pairs_hook=_object_without_duplicate_keys)
    except CompilePolicyError as exc:
        raise CompilePolicyError(f"compile policy {policy_path}: {exc}") from exc
    except (UnicodeDecodeError, json.JSONDecodeError) as exc:
        raise CompilePolicyError(f"compile policy {policy_path}: invalid JSON ({exc})") from exc
    if not isinstance(raw, dict):
        raise CompilePolicyError(f"compile policy {policy_path}: root must be a JSON object")

    version = raw.get("version")
    if isinstance(version, bool) or not isinstance(version, int) or version <= 0:
        raise CompilePolicyError(
            f"compile policy {policy_path}: version must be a positive integer"
        )
    date = _nonempty_string(raw, "date", f"compile policy {policy_path}")
    decision_ref = _nonempty_string(
        raw, "decision_ref", f"compile policy {policy_path}"
    )
    predicates = raw.get("predicates")
    if not isinstance(predicates, list) or not predicates:
        raise CompilePolicyError(
            f"compile policy {policy_path}: predicates must be a nonempty list"
        )

    predicate_ids: list[str] = []
    module_to_predicate: dict[str, str] = {}
    for index, predicate in enumerate(predicates):
        context = f"compile policy {policy_path}: predicates[{index}]"
        if not isinstance(predicate, dict):
            raise CompilePolicyError(f"{context} must be a JSON object")
        predicate_id = _nonempty_string(predicate, "id", context)
        if predicate_id in predicate_ids:
            raise CompilePolicyError(f"{context}: duplicate predicate id {predicate_id!r}")
        predicate_ids.append(predicate_id)
        _nonempty_string(predicate, "rationale", context)
        _nonempty_string(predicate, "derivation", context)

        modules = predicate.get("resolved_modules")
        if not isinstance(modules, list) or not modules:
            raise CompilePolicyError(
                f"{context}: resolved_modules must be a nonempty list"
            )
        for module_index, module in enumerate(modules):
            module_context = f"{context}.resolved_modules[{module_index}]"
            if not isinstance(module, str) or not module:
                raise CompilePolicyError(f"{module_context} must be a nonempty string")
            if module != module.strip() or not _SAFE_MODULE_RE.fullmatch(module):
                raise CompilePolicyError(
                    f"{module_context}: {module!r} is not a safe dotted metricguard module"
                )
            prior = module_to_predicate.get(module)
            if prior is not None:
                raise CompilePolicyError(
                    f"{module_context}: duplicate module {module!r} "
                    f"(already named by predicate {prior!r})"
                )
            module_to_predicate[module] = predicate_id

    module_names = tuple(sorted(module_to_predicate))
    module_paths = tuple(module.replace(".", "/") + ".py" for module in module_names)
    module_predicates = tuple(
        (module, module_to_predicate[module]) for module in module_names
    )
    return CompilePolicy(
        path=policy_path,
        sha256=hashlib.sha256(raw_bytes).hexdigest(),
        version=version,
        date=date,
        decision_ref=decision_ref,
        predicate_ids=tuple(predicate_ids),
        module_names=module_names,
        module_paths=module_paths,
        module_predicates=module_predicates,
    )
