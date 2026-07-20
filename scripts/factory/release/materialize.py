"""Release materializer (Phase 3 build factory, G2).

Generates the public repository tree from the private source tree by copying
ONLY the paths an inventory allowlist classifies as ``PUBLISH`` or
``THIN_PUBLIC`` — a strict deny-by-default allowlist. Anything that matches no
inventory bucket is unclassified and therefore forbidden; its presence blocks
materialization (fail-closed). After the copy, the generated tree is re-scanned
with the release leak scanner and materialization aborts on any finding.

Public API
----------
``materialize(src_root, dst_root, inventory) -> MaterializeResult``
    Copy the allowlisted subset of ``src_root`` into ``dst_root`` and verify the
    result. Raises :class:`UnclassifiedPathError` (deny-by-default) or
    :class:`LeakDetectedError` (leak scan) on failure.
``classify_path(rel, inventory) -> str | None``
    Classify one relative path into a bucket, or ``None`` when unclassified.
``is_shippable(bucket) -> bool``
    Whether a bucket is copied into the public tree.
``load_inventory(path) -> Inventory``
    Parse a ``release_inventory.yml`` (G0) descriptor.

The copy preserves no timestamps or permission metadata and walks in sorted
order, so the generated tree is deterministic and reproducible.
"""

from __future__ import annotations

import fnmatch
import json
import shutil
from collections.abc import Iterable, Mapping
from dataclasses import dataclass
from pathlib import Path

from scripts.factory.leak_scan import Finding, scan_artifact

__all__ = [
    "Inventory",
    "MaterializeResult",
    "MaterializeError",
    "UnclassifiedPathError",
    "LeakDetectedError",
    "SHIPPABLE_BUCKETS",
    "DENY_BUCKETS",
    "load_inventory",
    "classify_path",
    "is_shippable",
    "materialize",
]

# Buckets whose paths are copied into the public tree.
SHIPPABLE_BUCKETS: tuple[str, ...] = ("PUBLISH", "THIN_PUBLIC")
# Buckets whose paths are recognized but never shipped.
DENY_BUCKETS: tuple[str, ...] = ("PRIVATE", "COMPILE")

# Classification precedence: DENY buckets are evaluated first so a broad allow
# pattern can never override a private classification (deny-by-default).
_PRECEDENCE: tuple[str, ...] = ("PRIVATE", "COMPILE", "PUBLISH", "THIN_PUBLIC")


# ── Errors ──────────────────────────────────────────────────────────
class MaterializeError(RuntimeError):
    """Base class for a fail-closed release-materialization abort."""


class UnclassifiedPathError(MaterializeError):
    """One or more source paths match no inventory bucket (deny-by-default)."""

    def __init__(self, paths: Iterable[str]) -> None:
        self.paths: tuple[str, ...] = tuple(sorted(set(paths)))
        super().__init__(
            "deny-by-default: unclassified path(s) block release "
            "materialization: " + ", ".join(self.paths)
        )


class LeakDetectedError(MaterializeError):
    """The generated public tree failed the release leak scan."""

    def __init__(self, findings: Iterable[Finding]) -> None:
        self.findings: tuple[Finding, ...] = tuple(findings)
        categories = ", ".join(sorted({f.category for f in self.findings}))
        super().__init__(
            "release leak scan failed on the generated public tree: "
            f"{len(self.findings)} finding(s) [{categories}]"
        )


# ── Inventory ───────────────────────────────────────────────────────
@dataclass(frozen=True)
class Inventory:
    """An ordered, precedence-fixed mapping of bucket name -> glob patterns."""

    patterns: Mapping[str, tuple[str, ...]]


def load_inventory(path: Path | str) -> Inventory:
    """Load a ``release_inventory.yml`` (G0) descriptor.

    Accepts either a top-level ``buckets:`` mapping or a bare mapping of bucket
    name to pattern list. YAML is preferred; a JSON-compatible document is a
    transparent fallback if PyYAML is unavailable.
    """
    text = Path(path).read_text(encoding="utf-8")
    raw: object
    try:
        import yaml  # PyYAML is a scanner-suite dependency

        raw = yaml.safe_load(text)
    except ImportError:  # pragma: no cover - PyYAML ships with the suite
        raw = json.loads(text)

    if not isinstance(raw, dict):
        raise ValueError(f"inventory {path!s} is not a mapping")
    buckets = raw.get("buckets", raw)
    if not isinstance(buckets, dict):
        raise ValueError(f"inventory {path!s} has no 'buckets' mapping")

    patterns: dict[str, tuple[str, ...]] = {}
    for name in _PRECEDENCE:
        pats = buckets.get(name) or []
        if not isinstance(pats, list):
            raise ValueError(f"inventory bucket {name!r} must be a list")
        patterns[name] = tuple(str(p) for p in pats)
    return Inventory(patterns=patterns)


def _as_inventory(inventory: Inventory | Path | str) -> Inventory:
    if isinstance(inventory, Inventory):
        return inventory
    return load_inventory(inventory)


# ── Classification ──────────────────────────────────────────────────
def classify_path(rel: str, inventory: Inventory) -> str | None:
    """Return the bucket for a POSIX relative path, or ``None`` if unclassified.

    Matching is case-sensitive fnmatch; a single ``*`` crosses ``/``. DENY
    buckets win over ALLOW buckets by precedence.
    """
    normalized = rel.replace("\\", "/").lstrip("/")
    for bucket in _PRECEDENCE:
        for pattern in inventory.patterns.get(bucket, ()):
            if fnmatch.fnmatchcase(normalized, pattern):
                return bucket
    return None


def is_shippable(bucket: str | None) -> bool:
    """Whether a bucket's paths are copied into the public tree."""
    return bucket in SHIPPABLE_BUCKETS


# ── Result ──────────────────────────────────────────────────────────
@dataclass(frozen=True)
class MaterializeResult:
    """The outcome of a successful materialization."""

    src_root: str
    dst_root: str
    copied: tuple[str, ...]  # allowlisted rel paths shipped, sorted
    skipped: tuple[str, ...]  # classified-deny rel paths, not shipped, sorted


# ── Materialize ─────────────────────────────────────────────────────
def _iter_source_files(src_root: Path) -> list[str]:
    """Deterministic sorted list of regular files, skipping symlinks."""
    rels: list[str] = []
    for path in src_root.rglob("*"):
        if path.is_symlink():
            # Never follow symlinks into arbitrary content.
            continue
        if path.is_file():
            rels.append(path.relative_to(src_root).as_posix())
    return sorted(rels)


def materialize(
    src_root: Path | str,
    dst_root: Path | str,
    inventory: Inventory | Path | str,
) -> MaterializeResult:
    """Generate the public tree at ``dst_root`` from ``src_root``.

    Deny-by-default: copy ONLY ``PUBLISH`` / ``THIN_PUBLIC`` paths. Raise
    :class:`UnclassifiedPathError` if any file matches no bucket (nothing is
    copied in that case). After copying, run the release leak scan over the
    generated tree and raise :class:`LeakDetectedError` on any finding.
    """
    src = Path(src_root)
    dst = Path(dst_root)
    inv = _as_inventory(inventory)

    # Pass 1 — classify everything before touching the destination.
    ship: list[str] = []
    skip: list[str] = []
    unclassified: list[str] = []
    for rel in _iter_source_files(src):
        bucket = classify_path(rel, inv)
        if bucket is None:
            unclassified.append(rel)
        elif is_shippable(bucket):
            ship.append(rel)
        else:
            skip.append(rel)

    if unclassified:
        # Fail-closed: abort before writing anything to the destination.
        raise UnclassifiedPathError(unclassified)

    # Pass 2 — copy the allowlisted subset (data only; no metadata/timestamps).
    for rel in ship:
        source = src / rel
        target = dst / rel
        target.parent.mkdir(parents=True, exist_ok=True)
        shutil.copyfile(source, target)

    # Pass 3 — re-scan the generated tree; abort on any leak.
    findings = scan_artifact(dst, mode="release")
    if findings:
        raise LeakDetectedError(findings)

    return MaterializeResult(
        src_root=str(src),
        dst_root=str(dst),
        copied=tuple(ship),
        skipped=tuple(skip),
    )


def _main(argv: list[str]) -> int:  # pragma: no cover - thin CLI wrapper
    import argparse

    parser = argparse.ArgumentParser(
        description="Materialize the public MetricGuard tree (deny-by-default)."
    )
    parser.add_argument("src_root", help="private source tree to materialize from")
    parser.add_argument("dst_root", help="destination public tree (generated only)")
    parser.add_argument(
        "--inventory",
        required=True,
        help="path to release_inventory.yml (the allowlist)",
    )
    args = parser.parse_args(argv)

    try:
        result = materialize(args.src_root, args.dst_root, args.inventory)
    except MaterializeError as exc:
        print(f"MATERIALIZE FAILED: {exc}")
        return 1

    print(
        f"MATERIALIZE OK: copied {len(result.copied)} public file(s), "
        f"skipped {len(result.skipped)} private/compile file(s)"
    )
    return 0


if __name__ == "__main__":  # pragma: no cover
    import sys

    raise SystemExit(_main(sys.argv[1:]))
