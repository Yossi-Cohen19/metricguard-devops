"""Multiplicity-aware canonical equivalence comparator.

This module answers a single question for the artifact build factory: does the
scan output produced by a compiled/protected artifact mean the same thing as
the scan output produced by the source build? "The same thing" is a *semantic*
notion, not a byte identity — two runs may legitimately differ in volatile
fields (host, timestamp, elapsed time, absolute output paths, build version)
while being fully equivalent in every finding they report.

Design (the parts that matter)
------------------------------
1. **Canonical fingerprint per row.** Each finding is reduced to an *identity*
   fingerprint built from its normalized file path, rule id, line, column,
   metric/label identity, taint source, sink, and SSA sink — or, when the
   finding already carries a stable ``dedup_fingerprint``/``fingerprint``, that
   value. The fingerprint deliberately excludes mutable/"survival" fields
   (classification, severity, remediation, ...) so that a value change on an
   otherwise-identical finding is reported as a *changed* row rather than a
   removed+added pair.

2. **Multiset comparison, never a dict keyed on (rule,file,line).** Two distinct
   findings can share the same (rule id, file, line) yet differ by label, sink,
   or column. Collapsing them into a single dict key would silently drop one of
   them. Instead both sides are compared as *multisets* of fingerprints so that
   presence, absence, and duplicate-count deltas are all first-class drifts.

3. **Full-payload value comparison per matched row.** Within a matched
   fingerprint every non-identity, non-volatile field is compared — the explicit
   survival-critical list (classification, severity, confidence, taint/proof/
   validation markers, cost/impact, remediation, message) plus any other
   reporter payload field. Anything that differs is a drift. Because the
   comparison iterates the union of the keys actually present in the rows,
   fields added to the ``Finding`` model after this module was written join the
   comparison automatically — there is no field allowlist to rot.

4. **Location-level reconciliation.** A finding whose *identity* changed in
   exactly one ingredient at the same source location (e.g. one label rewritten)
   is reported as a single ``field_changed`` on that ingredient instead of a
   noisier removed+added pair.

Input contract
--------------
Compare the ``findings`` arrays of the RAW scan envelope
(``metricguard scan --format json --raw`` or ``MG_RAW_JSON=1``). The default
customer-mode JSON document is the *public projection*
(``reporters/public_json.py``), which deliberately strips engine internals; the
raw envelope is the shape that preserves the survival-critical proof fields
(``signal_classification``, ``validated_by``, ``proof_kind``, ``matched_gate``,
``false_positive_reason``, ``ssa_sink``) this comparator must see.

Public API
----------
``semantic_drift(source, artifact, *, volatile_fields=None,
source_errors=None, artifact_errors=None) -> list[Drift]``

An empty list means the two outputs are semantically identical. The invariant
``semantic_drift(x, x) == []`` holds for any input.
"""

from __future__ import annotations

import json
from collections import Counter
from collections.abc import Iterable
from dataclasses import dataclass
from typing import Any

__all__ = ["Drift", "semantic_drift", "DEFAULT_VOLATILE_FIELDS"]


# --------------------------------------------------------------------------- #
# Volatile and derived fields
# --------------------------------------------------------------------------- #
#: Fields normalized (ignored) before comparison *by default*. These carry no
#: semantic meaning about the findings themselves — only about where/when/how the
#: scan ran. Callers may override the whole set via ``volatile_fields``.
DEFAULT_VOLATILE_FIELDS: frozenset[str] = frozenset(
    {
        "scan_host",
        "scan_timestamp",
        "elapsed_ms",
        "duration_ms",
        "output",
        "version",
        "created_at",
    }
)

#: Derived-identity fields. They are a deterministic function of the identity
#: ingredients, so they are used to *key* rows but never independently compared
#: as values (that would double-report an identity change already captured by
#: the ingredient that produced it).
#:
#: Note on the current ``Finding`` model: ``dedup_fingerprint`` is declared
#: ``exclude=True`` and never reaches the raw JSON envelope — dumped rows carry
#: only the line-agnostic ``fingerprint``. The alias order below still prefers
#: ``dedup_fingerprint`` for in-process dict comparisons that have it.
_DERIVED_IDENTITY_FIELDS: frozenset[str] = frozenset({"fingerprint", "dedup_fingerprint"})


# --------------------------------------------------------------------------- #
# Field aliases — tolerate both model_dump() keys and short spec-example keys
# --------------------------------------------------------------------------- #
_PATH_KEYS = ("file_path", "file")
_LINE_KEYS = ("line_number", "line")
_COL_KEYS = ("column_number", "column")
_RULE_KEYS = ("rule_id",)
_METRIC_KEYS = ("metric_name",)
_LABEL_KEYS = ("label_or_tag_name", "label")
_SOURCE_KEYS = ("taint_source", "source")
_SINK_KEYS = ("sink", "sink_metric_context")
_SSA_SINK_KEYS = ("ssa_sink",)

#: Identity ingredients that may legitimately change one-at-a-time at the same
#: source location (used by the reconciliation pass). Ordered for determinism.
_VARIABLE_IDENTITY: tuple[tuple[str, tuple[str, ...]], ...] = (
    ("metric_name", _METRIC_KEYS),
    ("label_or_tag_name", _LABEL_KEYS),
    ("taint_source", _SOURCE_KEYS),
    ("sink", _SINK_KEYS),
    ("ssa_sink", _SSA_SINK_KEYS),
)


# --------------------------------------------------------------------------- #
# Drift record
# --------------------------------------------------------------------------- #
@dataclass
class Drift:
    """A single structured semantic difference between two scan outputs.

    ``kind`` is one of ``missing_in_artifact``, ``added_in_artifact``,
    ``count_delta``, ``field_changed``, ``error_drift``.
    """

    kind: str
    fingerprint: str
    detail: str
    field: str | None = None
    source_value: Any = None
    artifact_value: Any = None

    def to_dict(self) -> dict[str, Any]:
        return {
            "kind": self.kind,
            "fingerprint": self.fingerprint,
            "field": self.field,
            "source_value": self.source_value,
            "artifact_value": self.artifact_value,
            "detail": self.detail,
        }


# --------------------------------------------------------------------------- #
# Small helpers
# --------------------------------------------------------------------------- #
def _first(row: dict, keys: Iterable[str]) -> Any:
    """First present, non-None value among alias ``keys`` (else None)."""
    for k in keys:
        if k in row and row[k] is not None:
            return row[k]
    return None


def _norm_path(value: Any) -> str:
    if value is None:
        return ""
    s = str(value).replace("\\", "/")
    while s.startswith("./"):
        s = s[2:]
    return s


def _stable(value: Any) -> str:
    """Deterministic JSON-ish string for sorting / canonicalization."""
    try:
        return json.dumps(value, sort_keys=True, default=str, ensure_ascii=True)
    except TypeError:
        return str(value)


def _scrub(value: Any, drop: frozenset[str] | set[str]) -> Any:
    """Recursively drop ``drop`` keys from dicts so they never affect value
    comparison. Non-dict values are returned as-is (lists are walked)."""
    if isinstance(value, dict):
        return {k: _scrub(v, drop) for k, v in value.items() if k not in drop}
    if isinstance(value, (list, tuple)):
        return [_scrub(v, drop) for v in value]
    return value


def _fingerprint(row: dict) -> str:
    """Identity fingerprint for a finding row.

    Prefers a stable finding-provided dedup fingerprint; otherwise builds one
    from the canonical identity ingredients. Never includes survival fields, so
    a value change on an identical finding keeps the fingerprint stable.
    """
    provided = _first(row, ("dedup_fingerprint", "fingerprint"))
    if provided not in (None, ""):
        return "dedup:" + str(provided)
    parts = [
        _norm_path(_first(row, _PATH_KEYS)),
        str(_first(row, _RULE_KEYS) or ""),
        str(_first(row, _LINE_KEYS) or ""),
        str(_first(row, _COL_KEYS) or ""),
        str(_first(row, _METRIC_KEYS) or ""),
        str(_first(row, _LABEL_KEYS) or ""),
        str(_first(row, _SOURCE_KEYS) or ""),
        str(_first(row, _SINK_KEYS) or ""),
        str(_first(row, _SSA_SINK_KEYS) or ""),
    ]
    return "id:" + "||".join(parts)


def _core_location(row: dict) -> tuple[str, str, str, str]:
    return (
        _norm_path(_first(row, _PATH_KEYS)),
        str(_first(row, _RULE_KEYS) or ""),
        str(_first(row, _LINE_KEYS) or ""),
        str(_first(row, _COL_KEYS) or ""),
    )


def _variable_identity(row: dict) -> dict[str, str]:
    return {name: str(_first(row, keys) or "") for name, keys in _VARIABLE_IDENTITY}


def _canonical_value(row: dict, drop: frozenset[str] | set[str]) -> str:
    return _stable(_scrub(row, drop))


def _sort_key(d: Drift) -> tuple:
    return (
        d.kind,
        d.fingerprint,
        d.field or "",
        _stable(d.source_value),
        _stable(d.artifact_value),
        d.detail,
    )


# --------------------------------------------------------------------------- #
# Field-level comparison of two matched rows
# --------------------------------------------------------------------------- #
def _field_diffs(fp: str, srow: dict, arow: dict, drop: frozenset[str] | set[str]) -> list[Drift]:
    """Every non-volatile, non-derived field whose value differs between two
    rows that have been matched (either by identical fingerprint, or paired by
    the reconciliation pass) becomes one ``field_changed`` drift."""
    s = _scrub(srow, drop)
    a = _scrub(arow, drop)
    missing = object()
    out: list[Drift] = []
    for key in sorted(set(s) | set(a)):
        sv = s.get(key, missing)
        av = a.get(key, missing)
        if sv == av:
            continue
        if sv is missing:
            detail = f"field '{key}' present in artifact build only"
        elif av is missing:
            detail = f"field '{key}' present in source build only"
        else:
            detail = f"field '{key}' differs between source and artifact builds"
        out.append(
            Drift(
                "field_changed",
                fp,
                detail,
                field=key,
                source_value=None if sv is missing else sv,
                artifact_value=None if av is missing else av,
            )
        )
    return out


# --------------------------------------------------------------------------- #
# Matched-fingerprint comparison (both sides have this fingerprint)
# --------------------------------------------------------------------------- #
def _diff_matched_fp(
    fp: str, s_rows: list[dict], a_rows: list[dict], drop: frozenset[str] | set[str]
) -> list[Drift]:
    out: list[Drift] = []
    s_can = [(_canonical_value(r, drop), r) for r in s_rows]
    a_can = [(_canonical_value(r, drop), r) for r in a_rows]
    common = Counter(c for c, _ in s_can) & Counter(c for c, _ in a_can)

    # Rows whose full value is identical on both sides cancel out.
    seen: Counter = Counter()
    s_left: list[tuple[str, dict]] = []
    for c, r in s_can:
        if seen[c] < common[c]:
            seen[c] += 1
        else:
            s_left.append((c, r))
    seen = Counter()
    a_left: list[tuple[str, dict]] = []
    for c, r in a_can:
        if seen[c] < common[c]:
            seen[c] += 1
        else:
            a_left.append((c, r))

    # Deterministic pairing of value-differing leftovers -> field_changed.
    s_left.sort(key=lambda x: x[0])
    a_left.sort(key=lambda x: x[0])
    for i in range(min(len(s_left), len(a_left))):
        out.extend(_field_diffs(fp, s_left[i][1], a_left[i][1], drop))

    # Any residual multiplicity difference on a shared fingerprint is a drift in
    # its own right (never collapse duplicates).
    if len(s_rows) != len(a_rows):
        out.append(
            Drift(
                "count_delta",
                fp,
                f"fingerprint present {len(s_rows)}x in source build, "
                f"{len(a_rows)}x in artifact build",
                field=None,
                source_value=len(s_rows),
                artifact_value=len(a_rows),
            )
        )
    return out


# --------------------------------------------------------------------------- #
# Reconciliation of source-only vs artifact-only rows
# --------------------------------------------------------------------------- #
def _reconcile(
    src_only: list[tuple[str, dict]],
    art_only: list[tuple[str, dict]],
    drop: frozenset[str] | set[str],
) -> list[Drift]:
    out: list[Drift] = []
    src_only = sorted(src_only, key=lambda x: (x[0], _canonical_value(x[1], drop)))
    art_only = sorted(art_only, key=lambda x: (x[0], _canonical_value(x[1], drop)))
    used = [False] * len(art_only)

    unmatched_src: list[tuple[str, dict]] = []
    for sfp, srow in src_only:
        core_s = _core_location(srow)
        ing_s = _variable_identity(srow)
        match = -1
        for j, (_afp, arow) in enumerate(art_only):
            if used[j] or _core_location(arow) != core_s:
                continue
            ing_a = _variable_identity(arow)
            differing = [k for k in ing_s if ing_s[k] != ing_a[k]]
            if len(differing) == 1:
                match = j
                break
        if match >= 0:
            used[match] = True
            out.extend(_field_diffs(sfp, srow, art_only[match][1], drop))
        else:
            unmatched_src.append((sfp, srow))

    for sfp, _srow in unmatched_src:
        out.append(
            Drift(
                "missing_in_artifact",
                sfp,
                "finding present in source build but absent from artifact build",
            )
        )
    for j, (afp, _arow) in enumerate(art_only):
        if not used[j]:
            out.append(
                Drift(
                    "added_in_artifact",
                    afp,
                    "finding present in artifact build but absent from source build",
                )
            )
    return out


# --------------------------------------------------------------------------- #
# Engine-error comparison
# --------------------------------------------------------------------------- #
def _diff_errors(
    src_errors: list, art_errors: list, drop: frozenset[str] | set[str]
) -> list[Drift]:
    def canon(e: Any) -> str:
        return _stable(_scrub(e, drop)) if isinstance(e, (dict, list)) else str(e)

    s = Counter(canon(e) for e in src_errors)
    a = Counter(canon(e) for e in art_errors)
    out: list[Drift] = []
    for key in sorted(set(s) | set(a)):
        sc, ac = s[key], a[key]
        if sc == ac:
            continue
        try:
            value: Any = json.loads(key)
        except (ValueError, TypeError):
            value = key
        out.append(
            Drift(
                "error_drift",
                "engine-errors",
                f"engine error occurs {sc}x in source build, {ac}x in artifact build",
                field=None,
                source_value={"value": value, "count": sc},
                artifact_value={"value": value, "count": ac},
            )
        )
    return out


# --------------------------------------------------------------------------- #
# Public entry point
# --------------------------------------------------------------------------- #
def semantic_drift(
    source: list[dict],
    artifact: list[dict],
    *,
    volatile_fields: set[str] | None = None,
    source_errors: list | None = None,
    artifact_errors: list | None = None,
) -> list[Drift]:
    """Return the semantic drift between two scan-output finding lists.

    An empty list means the two outputs are semantically identical. The
    invariant ``semantic_drift(x, x) == []`` holds for any input.

    Parameters
    ----------
    source, artifact:
        The ``findings`` arrays (lists of finding dicts) from the RAW scan
        envelope (``metricguard scan --format json --raw`` or
        ``MG_RAW_JSON=1``) for the source build and the compiled artifact
        respectively. The default customer-mode JSON document is the public
        projection and strips the proof-bearing fields this comparator must
        pin — always feed the raw envelope.
    volatile_fields:
        Field names to normalize (ignore) before comparison. When ``None`` the
        :data:`DEFAULT_VOLATILE_FIELDS` set is used; pass an explicit set to
        override it entirely.
    source_errors, artifact_errors:
        Optional engine-level error lists (the separate ``errors`` array). When
        provided they are compared as multisets and reported as ``error_drift``.
    """
    vol = set(DEFAULT_VOLATILE_FIELDS if volatile_fields is None else volatile_fields)
    # Derived identity fields are always excluded from value comparison; they are
    # keyed on, not compared.
    drop = frozenset(vol | _DERIVED_IDENTITY_FIELDS)

    src_groups: dict[str, list[dict]] = {}
    for r in source:
        src_groups.setdefault(_fingerprint(r), []).append(r)
    art_groups: dict[str, list[dict]] = {}
    for r in artifact:
        art_groups.setdefault(_fingerprint(r), []).append(r)

    drifts: list[Drift] = []
    src_only: list[tuple[str, dict]] = []
    art_only: list[tuple[str, dict]] = []

    for fp in sorted(set(src_groups) | set(art_groups)):
        s_rows = src_groups.get(fp, [])
        a_rows = art_groups.get(fp, [])
        if s_rows and a_rows:
            drifts.extend(_diff_matched_fp(fp, s_rows, a_rows, drop))
        elif s_rows:
            src_only.extend((fp, r) for r in s_rows)
        else:
            art_only.extend((fp, r) for r in a_rows)

    drifts.extend(_reconcile(src_only, art_only, drop))

    if source_errors is not None or artifact_errors is not None:
        drifts.extend(_diff_errors(source_errors or [], artifact_errors or [], drop))

    drifts.sort(key=_sort_key)
    return drifts
