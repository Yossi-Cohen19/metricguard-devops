#!/usr/bin/env python3
"""Fail closed unless an EC2 shard has exact, healthy SSA reports."""

from __future__ import annotations

import argparse
import json
import os
import re
from collections.abc import Set as AbstractSet
from dataclasses import dataclass
from pathlib import Path
from typing import Any

from metricguard.core import ssa_health_contract as _contract
from metricguard.core.config import _DEFAULT_IGNORED_DIRS

# The status vocabulary is owned by metricguard/core/ssa_health_contract.py,
# the same module the public report decides scan_health from; these names are
# kept for the validator's own legs and for the tooling that reads them.
_TS_LANGUAGES = ("typescript", "javascript")
_TS_INTENTIONAL_SKIP_REASONS = _contract._TS_INTENTIONAL_SKIP_REASONS
_TS_INTENTIONAL_SKIP_STATUS = _contract._TS_INTENTIONAL_SKIP_STATUS
_HEALTHY_TS_STATUSES = _contract.TS_COMPLETE_STATUSES
_HEALTHY_GO_STATUSES = (
    _contract.GO_COMPLETE_STATUSES | _contract.GO_NOT_APPLICABLE_STATUSES
)
_BENIGN_GO_SKIP_STATUSES = _contract.GO_BENIGN_SKIP_STATUSES
_HEALTHY_JAVA_STATUSES = (
    _contract.JAVA_NOT_APPLICABLE_STATUSES | _contract.JAVA_COMPLETE_STATUSES
)
# Round1033 allowed-class contract (C# precedent extended to Go/Java):
# a proof-bound structured degradation stays VISIBLE (raw counters and named
# status keep counting it) but validates healthy when — and only when — every
# claimed unit carries a coherent proof entry. Near-miss (missing/invalid
# proof field, count mismatch, duplicate unit) stays unhealthy.
# `source_coverage_gap_disclosed` (Ruling C, 2026-09-01): the module's ONLY
# degradation signal is the analyzer's omitted-bodies receipt, stated per unit.
# It stays `degraded` and the receipt stays in the report — the census still
# sees the loss — but a disclosed, itemized, self-consistent coverage gap is a
# proof-carrying degradation, not the unattributed `partial_recovered`
# catch-all, so the SHARD validates healthy on it.
_ALLOWED_GO_DEGRADED_STATUSES = _contract.GO_ATTRIBUTED_GAP_STATUSES
# The analyzer's own coverage-receipt diagnostic. It carries the words
# "degraded coverage", so an accepted module's disclosure must be discounted
# against its proof exactly as the upstream evidence warning is — otherwise the
# receipt fails the shard it was just exempted from.
_GO_SOURCE_COVERAGE_EVIDENCE_MARKER = "SSA: source function coverage incomplete:"
_GO_SOURCE_COVERAGE_ENTRY_KEYS = {
    "module_root",
    "health_class",
    "omitted_source_body_packages",
    "omitted_source_function_bodies",
    "units",
}
_GO_SOURCE_COVERAGE_UNIT_KEYS = {"package", "declared_bodies", "attribution"}
_GO_SOURCE_COVERAGE_LOCAL_CONSTRAINT_KEYS = _GO_SOURCE_COVERAGE_UNIT_KEYS | {
    "local_type_errors", "constraint_proof",
}
_GO_SOURCE_COVERAGE_LOCAL_CONSTRAINT = "constraint_excluded_local_type_error"
_GO_SOURCE_COVERAGE_ATTRIBUTIONS = {
    "ill_typed_dependency",
    "no_errored_dependency",
    "closure_incomplete",
    _GO_SOURCE_COVERAGE_LOCAL_CONSTRAINT,
}
# Mirrors the analyzer's `maxSourceCoverageGapUnits`. Past it the producer
# emits no list rather than a truncated one, so a longer list is already a
# contract violation.
_GO_SOURCE_COVERAGE_UNIT_CAP = 2000
_GO_UPSTREAM_WARNING_PREFIX = "Go SSA module upstream type-broken ("
# The analyzer's production-type-error warning is the EVIDENCE the
# `upstream_type_broken` class is built on, and the class's eligibility check
# requires the module to carry it — so an accepted module can never exist
# without it. It carries the bare word "degraded", so the generic degraded
# detector would otherwise veto the very class it evidences. Discount it
# against the positive proof, one entry per accepted module and never more.
_GO_UPSTREAM_EVIDENCE_MARKER = "production package(s) carry type-check errors"
_GO_GENERATED_WARNING_PREFIX = "Go SSA module generated sources absent ("
_GO_ATTRIBUTED_WARNING_PREFIX = (
    "Go SSA module production analysis failures attributed ("
)
_GO_ATTRIBUTED_CLASSES = {
    "cgo/build-constraint",
    "generated-symbol",
    "dependency",
    "list-error",
    "parse-error",
    "type-error",
}
_GO_ATTRIBUTED_RECEIPT_CAP = 2000
_DAPR_CALLER_FANOUT_WARNING = (
    "SSA: caller fan-out traversal incomplete for "
    "github.com/dapr/dapr/pkg/diagnostics/utils.WithTags param[1:opts] "
    "(135 callers, state budget exhausted at "
    "(*github.com/dapr/dapr/pkg/diagnostics.serviceMetrics).ComponentInitFailed "
    "param[0:s] caller 11/36 actual "
    "*github.com/dapr/dapr/pkg/diagnostics.serviceMetrics after 512 distinct "
    "states) — degraded coverage"
)
_DAPR_CALLER_FANOUT_MODULE_WARNING = (
    "Go SSA module coverage degraded "
    "(caller_fanout_incomplete=1,package_errors=1) — degraded coverage"
)
_ALLOY_INVALID_LOCAL_REPLACEMENT_SOURCE_SHA = (
    "041d2911a30a53f2c9c0317333aedee108a56b0a"
)
_ALLOY_INVALID_LOCAL_REPLACEMENT_WARNING = re.compile(
    r"^go mod download rc=1 after [0-9]+(?:\.[0-9]+)?s: go: "
    r"github\.com/DataDog/datadog-agent/comp/core/configstreamconsumer/def@"
    r"v0\.0\.0-00010101000000-000000000000: invalid version: unknown revision "
    r"000000000000\n — degraded coverage$"
)
_GO_ATTRIBUTED_FAILURE_KEYS = {
    "failure_index",
    "package",
    "error_class",
    "go_error_kind",
    "error_line",
    "proof_kind",
    "proof_detail",
}
_GO_ATTRIBUTED_PROOF_KINDS = {
    "cgo/build-constraint": {
        "cgo_disabled",
        "goos_build_constraint",
        "dependency_build_constraint",
    },
    "generated-symbol": {
        "go_generate_output_absent",
        "proto_generated_absent",
        "yacc_generated_absent",
        "goin_template_output_absent",
        "embed_pattern_unmatched",
    },
    "dependency": {
        "resolved_dep_symbol",
        "resolved_dep_type",
    },
    "list-error": {"packages_list_error"},
    "parse-error": {"packages_parse_error"},
    "type-error": {"compiler_type_error"},
}
_ALLOWED_JAVA_DEGRADED_STATUSES = _contract.JAVA_ATTRIBUTED_GAP_STATUSES
# Java build-manifest census (D2).
#
# The Java SSA engine analyses at the PROJECT level: without a build manifest it
# cannot enumerate sources or resolve bindings, so it emits
# health_status="no_build_manifest" and analyses zero projects. On an OSS repo
# shard that is a genuine defect and must stay shard-fatal — it is exactly how a
# real Java SSA outage surfaced (a mis-resolved jar meant the engine never ran,
# commit 284505f04). On a corpus that contains NO build manifest at all it is
# instead the only correct answer the engine can give, and no amount of engine
# health can change it.
#
# The discriminator is therefore not a relaxed assertion but a filesystem
# census: `--source-root` makes the validator count real build manifests in the
# scanned tree. Zero manifests is the ONLY condition under which the
# no_build_manifest class is accepted, and even then only against the exact
# receipt shape below. One manifest anywhere in the tree and nothing changes.
#
# Marker list mirrors metricguard/scanners/java_ssa_scanner.py:2381-2394
# (_JAVA_BUILD_MARKERS) so the census asks the same question the engine does.
_JAVA_BUILD_MANIFEST_NAMES = {
    "pom.xml",
    "build.gradle",
    "build.gradle.kts",
    "settings.gradle",
    "settings.gradle.kts",
    "build.xml",
    "build.sbt",
    "BUILD.bazel",
    "BUILD",
    "MODULE.bazel",
    "WORKSPACE.bazel",
    "WORKSPACE",
}
_JAVA_CENSUS_PRUNED_DIRS = frozenset(_DEFAULT_IGNORED_DIRS) | {".git"}
# Mirrors the scanner's canonical language census in ``metricguard.cli``.
_SOURCE_FILE_SUFFIXES = {
    ".bash",
    ".cc",
    ".cjs",
    ".conf",
    ".cpp",
    ".cs",
    ".cts",
    ".cxx",
    ".dart",
    ".ex",
    ".exs",
    ".go",
    ".gradle",
    ".groovy",
    ".hcl",
    ".hpp",
    ".java",
    ".js",
    ".json",
    ".json5",
    ".jsonc",
    ".jsx",
    ".kt",
    ".kts",
    ".lua",
    ".mjs",
    ".mts",
    ".ndjson",
    ".php",
    ".py",
    ".pyw",
    ".rb",
    ".rs",
    ".scala",
    ".sh",
    ".sql",
    ".swift",
    ".tf",
    ".toml",
    ".ts",
    ".tsx",
    ".yaml",
    ".yml",
}
_JAVA_TOOLCHAIN_BUILD_SYSTEMS = {"gradle", "bazel", "ant", "sbt", "android"}
_RULED_JAVA_TOOLCHAIN_BUILD_SYSTEMS = {"gradle", "bazel"}
_HEALTHY_CSHARP_STATUSES = (
    _contract.CSHARP_COMPLETE_STATUSES | _contract.CSHARP_NOT_APPLICABLE_STATUSES
)
_ALLOWED_CSHARP_DEGRADED_STATUSES = _contract.CSHARP_ATTRIBUTED_GAP_STATUSES
_CSHARP_DEGRADED_BUILD_FAILURE_KINDS = {
    "non_csharp_project",
    "no_compile_target",
    "unsupported_tfm",
    "msbuild_property_function_unsupported",
    "missing_internal_build_tooling",
    "broken_project_reference",
    "missing_workload",
}
_ALLOWED_CSHARP_ADHOC_REASONS = {
    "present_source_recovery_adhoc",
    "msbuild_failure_adhoc",
    "legacy_project_adhoc",
}
_CSHARP_COVERAGE_WARNING_RE = _contract.CSHARP_COVERAGE_WARNING_RE
_ALLOWED_CSHARP_ERROR_CLASSES = {
    "apphost_build_gap",
    "build_policy_diagnostic",
    "non_csharp_project_ignored",
    "nonproduction_build_gap",
    "stale_project_reference",
    "stale_solution_reference",
    "template_placeholder",
}
_RECOVERABLE_JAVA_ERROR_CLASSES = {
    "jdt_batch_crash",
    "jdt_one_file_binding_crash",
    "jdt_retry_subbatch_crash",
}
_PROJECT_ROLES = {"generated", "production", "sample", "template", "test"}
_REQUIRED_TS_KEYS = {
    "engine_available",
    "source_files_discovered",
    "files_dispatched",
    "files_intentionally_skipped",
    "skip_reason_counts",
    "parent_projects_prescanned",
    "worker_summary_receipts_expected",
    "worker_summary_receipts_received",
    "worker_summary_receipts_rejected",
    "projects_attempted",
    "projects_analyzed",
    "projects_completed",
    "projects_envelopes_received",
    "projects_with_errors",
    "project_timeouts",
    "project_crashes",
    "projects_degraded",
    "source_files",
    "summary_captured",
    "status",
    "degraded",
    "degraded_classes",
    "error_classes",
    "errors",
    "timeout_detail_phases",
}
_REQUIRED_PROJECT_KEYS = {
    "projects_analyzed",
    "projects_completed",
    "projects_with_errors",
    "project_timeouts",
    "project_crashes",
    "health_status",
}
_REQUIRED_CSHARP_KEYS = _REQUIRED_PROJECT_KEYS | {
    "degraded_classes",
    "error_classes",
    "errors",
    "project_roles",
    "source_files",
    "status_breakdown",
}
# C# helper schema versions whose per-project receipts carry the exact field
# shape checked below.
#
# This validator reads REPORTS, including ones already captured on disk from
# earlier rounds (tests/fixtures/ad_canary4_csharp/*.csharp_block.json are real
# round1036 blocks emitted at schema 3). A single-literal gate therefore has to
# be a SET, not a bump: rewriting those captured artifacts to claim a version
# the run did not emit would falsify recorded evidence, and dropping 3 would
# make every historical report fail a check about a receipt shape that did not
# change. A5 (1.9.2) added stats.cross_project_index_status → schema 4; the
# receipt fields asserted here (class / analysis_attempted / counts / mode) are
# identical in both, so both are accepted. Add a version here only when the
# receipt shape itself is still satisfied by it.
# S7R added the emission-sink tuple (sink_provider / sink_symbol /
# sink_signature_status / sink_match_mode / sink_arg_index / sink_file /
# sink_line / sink_column / proof_observation_line_is_sink) to the per-FINDING
# helper rows → schema 5.  None of the receipt fields asserted here lives on a
# finding row, so the recovery-receipt shape is unchanged and 5 is accepted on
# the same basis as 4.
_CSHARP_RECEIPT_SCHEMA_VERSIONS = frozenset({3, 4, 5})
_REQUIRED_JAVA_KEYS = _REQUIRED_PROJECT_KEYS | {
    "projects_discovered",
    "projects_attempted",
    "projects_envelopes_received",
    "projects_degraded",
    "jdt_batch_crashes",
    "jdt_recovered_with_bindings",
    "jdt_no_binding_fallback_files",
    "jdt_skipped_files",
    "status_breakdown",
    "degraded_classes",
    "error_classes",
    "errors",
    "project_roles",
    "source_files",
    "source_set_complete",
    "source_walk_failures",
    "source_header_read_failures",
    "source_files_omitted",
}
_REQUIRED_GO_KEYS = {
    "modules_discovered",
    "modules_analyzed",
    "modules_completed",
    "modules_not_applicable",
    "modules_skipped",
    "modules_with_errors",
    "modules_degraded",
    "packages_loaded",
    "type_check_failures",
    "trace_timeouts",
    "caller_fanout_incomplete",
    "wrapper_proof_panics",
    "degraded_coverage_diagnostics",
    "analysis_status",
    "health_status",
    "timed_out_at_phase",
    "panic_recovered",
    "errors",
}
_EMPTY_FINDINGS_GO_FAILURE_MARKERS = (
    "no valid packages loaded",
    "0 packages loaded",
)


def _load_json(path: Path, problems: list[str]) -> dict[str, Any] | None:
    try:
        payload = json.loads(path.read_text(encoding="utf-8"))
    except (OSError, json.JSONDecodeError) as exc:
        problems.append(f"{path.name}:invalid_json:{type(exc).__name__}")
        return None
    if not isinstance(payload, dict):
        problems.append(f"{path.name}:root_not_object")
        return None
    return payload


def _summary_go_applicability(summary: object) -> bool | None:
    """Return Go applicability only from the producer's complete census.

    ``cli.py`` emits ``files_scanned`` and ``files_by_language`` from the same
    ``files_to_scan`` population.  Their exact sum is therefore a source
    applicability receipt: a complete census with no ``go`` key proves that
    Go SSA is not applicable, while a missing/incoherent census is unknown.
    """
    if not isinstance(summary, dict):
        return None
    files_scanned = summary.get("files_scanned")
    languages = summary.get("files_by_language")
    if (
        type(files_scanned) is not int
        or files_scanned < 0
        or not isinstance(languages, dict)
    ):
        return None
    total = 0
    for count in languages.values():
        if type(count) is not int or count < 0:
            return None
        total += count
    if total != files_scanned:
        return None
    go_count = languages.get("go", 0)
    if type(go_count) is not int or go_count < 0:
        return None
    return go_count > 0


@dataclass(frozen=True)
class _SourceCensus:
    source_files: int
    go_sources: int
    java_sources: int
    java_build_manifests: int


@dataclass(frozen=True)
class _ResolvedSourceRoot:
    root: Path
    census: _SourceCensus


def _source_tree_census(source_root: Path) -> tuple[_SourceCensus | None, str | None]:
    """Census regular source files without following links out of the tree."""
    source_files = 0
    go_sources = 0
    java_sources = 0
    java_build_manifests = 0
    walk_errors: list[OSError] = []
    for current, dirnames, filenames in os.walk(
        source_root,
        topdown=True,
        onerror=walk_errors.append,
        followlinks=False,
    ):
        current_path = Path(current)
        traversable_dirs: list[str] = []
        for name in dirnames:
            if name.startswith(".") or name in _JAVA_CENSUS_PRUNED_DIRS:
                continue
            try:
                if (current_path / name).is_symlink():
                    continue
            except OSError as exc:
                walk_errors.append(exc)
                continue
            traversable_dirs.append(name)
        dirnames[:] = traversable_dirs
        for name in filenames:
            path = current_path / name
            try:
                is_regular_file = not path.is_symlink() and path.is_file()
            except OSError as exc:
                walk_errors.append(exc)
                continue
            if not is_regular_file:
                continue
            if name in _JAVA_BUILD_MANIFEST_NAMES:
                java_build_manifests += 1
            suffix = path.suffix.lower()
            if suffix not in _SOURCE_FILE_SUFFIXES:
                continue
            source_files += 1
            go_sources += suffix == ".go"
            java_sources += suffix == ".java"
    if walk_errors:
        return None, f"walk_error:{type(walk_errors[0]).__name__}"
    if source_files == 0:
        return None, "no_language_markers"
    return (
        _SourceCensus(
            source_files=source_files,
            go_sources=go_sources,
            java_sources=java_sources,
            java_build_manifests=java_build_manifests,
        ),
        None,
    )


def _report_source_root(
    report: Path,
    source_root: Path,
    *,
    direct_tree: bool = False,
) -> tuple[_ResolvedSourceRoot | None, str | None]:
    """Resolve one report to its source clone without using report identity.

    The launcher clone loop names each destination from the same basename that
    becomes the ``mg_<repo>`` report stem.  ``--single-report`` explicitly
    supplies the scanned tree itself, whose language markers may live at any
    depth.  Missing per-report mappings stay unknown rather than falling back
    to the unrelated parent of the clone set.
    """
    if direct_tree:
        candidate = source_root
    else:
        report_name = report.name.removesuffix(".dev.json").removeprefix("mg_")
        candidate = source_root / report_name
    if not candidate.is_dir():
        return None, "report_mapping_missing"
    census, reason = _source_tree_census(candidate)
    if census is None:
        return None, reason
    return _ResolvedSourceRoot(root=candidate, census=census), None


def _validate_empty_findings_go_receipt(
    payload: dict[str, Any],
    label: str,
    problems: list[str],
    *,
    go_applicability: bool | None = None,
) -> None:
    """Reject EF-B10's empty-success shape without rejecting a clean zero.

    A complete producer census proves either Go applicability or non-
    applicability.  A source-root census is only a fallback when the report
    erased or malformed its language fields; it must not override a complete
    producer census (which may intentionally exclude ignored source paths).
    The erased-census ``double_silent`` signature is only actionable when that
    source-backed applicability is ``True``; otherwise the validator records
    ``go_applicability_unknown`` rather than guessing that a non-Go empty
    report was an SSA failure.
    """
    if payload.get("findings") != []:
        return

    summary = payload.get("summary")
    languages = summary.get("files_by_language") if isinstance(summary, dict) else None
    go_source_count = (
        languages.get("go", 0) if isinstance(languages, dict) else 0
    )
    summary_applicability = _summary_go_applicability(summary)
    if summary_applicability is not None:
        go_applicability = summary_applicability
    go_census_present = (
        isinstance(languages, dict) and "go" in languages
    )
    engines = payload.get("ssa_engines")
    go_block = engines.get("go") if isinstance(engines, dict) else None

    signatures: set[str] = set()
    if go_source_count > 0 and not isinstance(go_block, dict):
        signatures.add("missing_receipt")
    if isinstance(go_block, dict):
        health = go_block.get("health_status")
        health_names = set(health) if isinstance(health, dict) else set()
        if health_names & {"degraded_load_failed", "packages_zero"}:
            signatures.add("failed_health_status")
        discovered = go_block.get("modules_discovered")
        analyzed = go_block.get("modules_analyzed")
        packages_loaded = go_block.get("packages_loaded")
        if (
            isinstance(packages_loaded, int)
            and not isinstance(packages_loaded, bool)
            and packages_loaded == 0
            and any(
                isinstance(value, int)
                and not isinstance(value, bool)
                and value > 0
                for value in (discovered, analyzed)
            )
        ):
            signatures.add("zero_packages")

    diagnostic_collections = [
        payload.get("engine_errors"),
        payload.get("errors"),
        go_block.get("errors") if isinstance(go_block, dict) else None,
    ]
    go_diagnostic_seen = False
    for entries in diagnostic_collections:
        if not isinstance(entries, list):
            continue
        for entry in entries:
            if not isinstance(entry, dict):
                continue
            engine = str(entry.get("engine", "")).strip().lower().replace("_", "-")
            level = str(entry.get("level", "")).strip().lower()
            message = str(entry.get("message", "")).strip().lower()
            go_scoped = engine == "go-ssa" or "go ssa" in message
            if not go_scoped:
                continue
            go_diagnostic_seen = True
            # Error-level Go diagnostics are affirmative producer failures.
            # Warning-level matching is restricted to the two producer-emitted
            # coverage messages; informational text never marks health red.
            # The memory-partition producer's honored-limit warning is not a
            # marker because it continues with the requested limit.
            if level == "error" or (
                level == "warning"
                and any(
                    marker in message
                    for marker in _EMPTY_FINDINGS_GO_FAILURE_MARKERS
                )
            ):
                signatures.add("failed_diagnostic")

    if not isinstance(go_block, dict) and not go_diagnostic_seen:
        if go_applicability is True and not go_census_present:
            signatures.add("double_silent")
        elif go_applicability is None:
            signatures.add("go_applicability_unknown")

    if signatures:
        problems.append(
            f"{label}:empty_findings_go_ssa_unhealthy="
            f"{','.join(sorted(signatures))}"
        )


def _require_keys(
    block: dict[str, Any], required: set[str], label: str, problems: list[str]
) -> bool:
    missing = sorted(required - block.keys())
    if missing:
        problems.append(f"{label}:missing_keys={','.join(missing)}")
        return False
    return True


def _count(block: dict[str, Any], key: str, label: str, problems: list[str]) -> int:
    value = block.get(key)
    if type(value) is not int or value < 0:
        problems.append(f"{label}:{key}=invalid")
        return -1
    return value


def _counter_map(
    value: Any, field: str, label: str, problems: list[str]
) -> dict[str, int] | None:
    if not isinstance(value, dict):
        problems.append(f"{label}:{field}=invalid")
        return None
    normalized: dict[str, int] = {}
    for raw_key, raw_count in value.items():
        if not isinstance(raw_key, str) or not raw_key.strip():
            problems.append(f"{label}:{field}=invalid")
            return None
        key = raw_key.strip().lower()
        if key in normalized or type(raw_count) is not int or raw_count < 0:
            problems.append(f"{label}:{field}.{key}=invalid")
            return None
        normalized[key] = raw_count
    return normalized


_TRUNCATED_SENTINEL_RE = re.compile(r"^\+(\d+) more truncated$")
_TRUNCATION_LEVELS = {"error", "warning", "info"}


def _truncated_count(entry: dict[str, Any], label: str, problems: list[str]) -> int:
    message = entry.get("message")
    message_count: int | None = None
    if isinstance(message, str):
        match = _TRUNCATED_SENTINEL_RE.fullmatch(message.strip())
        if match:
            message_count = int(match.group(1))
    raw = entry.get("truncated_count")
    structured_count: int | None = None
    if raw is not None:
        if type(raw) is not int or raw < 0:
            problems.append(f"{label}:truncated_count=invalid")
            return 1
        structured_count = raw
    truncated = entry.get("truncated")
    if truncated is not None and type(truncated) is not bool:
        problems.append(f"{label}:truncated=invalid")
        return 1
    if (
        structured_count is not None
        and message_count is not None
        and structured_count != message_count
    ):
        problems.append(f"{label}:truncation_fields_mismatch")
        return max(1, structured_count, message_count)
    count = structured_count if structured_count is not None else (message_count or 0)
    if truncated is True and count == 0:
        problems.append(f"{label}:truncation_fields_mismatch")
        return 1
    if truncated is False and count > 0:
        problems.append(f"{label}:truncation_fields_mismatch")
    return count


def _truncated_level_counts(
    entry: dict[str, Any], count: int, label: str, problems: list[str]
) -> dict[str, int] | None:
    """Validate which severities were lost and the sentinel's rendered level."""
    raw = entry.get("truncated_level_counts")
    if not isinstance(raw, dict):
        problems.append(f"{label}:truncated_level_counts=missing_or_invalid")
        return None
    if set(raw) != _TRUNCATION_LEVELS:
        problems.append(f"{label}:truncated_level_counts=invalid")
        return None
    if any(type(value) is not int or value < 0 for value in raw.values()):
        problems.append(f"{label}:truncated_level_counts=invalid")
        return None
    if sum(raw.values()) != count:
        problems.append(f"{label}:truncated_level_counts_mismatch")
        return None
    counts = {level: raw[level] for level in _TRUNCATION_LEVELS}
    expected_level = (
        "error"
        if counts["error"] > 0
        else "warning"
        if counts["warning"] > 0
        else "info"
    )
    if str(entry.get("level", "")).strip().lower() != expected_level:
        problems.append(f"{label}:truncated_level_mismatch")
        return None
    return counts


def _coverage_degrading_error_count(
    value: Any,
    field: str,
    label: str,
    problems: list[str],
    *,
    warning_markers: tuple[str, ...] = ("degraded",),
    allowed_warning_indexes: set[int] | None = None,
) -> int:
    if not isinstance(value, list):
        problems.append(f"{label}:{field}=invalid")
        return -1
    degraded = 0
    for index, entry in enumerate(value):
        if not isinstance(entry, dict):
            problems.append(f"{label}:{field}[{index}]=invalid")
            continue
        level = entry.get("level")
        message = entry.get("message")
        if (
            not isinstance(level, str)
            or level.strip().lower() not in {"info", "warning", "error"}
            or not isinstance(message, str)
        ):
            problems.append(f"{label}:{field}[{index}]=invalid")
            continue
        normalized_level = level.strip().lower()
        entry_label = f"{label}:{field}[{index}]"
        truncated = _truncated_count(entry, entry_label, problems)
        if truncated > 0:
            level_counts = _truncated_level_counts(
                entry, truncated, entry_label, problems
            )
            if (
                level_counts is None
                or level_counts["warning"] > 0
                or level_counts["error"] > 0
            ):
                degraded += 1
            continue
        if (
            normalized_level == "error"
            or (
                normalized_level == "warning"
                and index not in (allowed_warning_indexes or set())
                and any(marker in message.lower() for marker in warning_markers)
            )
        ):
            degraded += 1
    return degraded


def _go_degraded_error_count(value: Any, label: str, problems: list[str]) -> int:
    if not isinstance(value, list):
        problems.append(f"{label}:errors=invalid")
        return -1
    degraded = 0
    for index, entry in enumerate(value):
        if not isinstance(entry, dict):
            problems.append(f"{label}:errors[{index}]=invalid")
            continue
        level = entry.get("level")
        message = entry.get("message")
        if (
            not isinstance(level, str)
            or level.strip().lower() not in {"info", "warning", "error"}
            or not isinstance(message, str)
        ):
            problems.append(f"{label}:errors[{index}]=invalid")
            continue
        lowered = message.lower()
        entry_label = f"{label}:errors[{index}]"
        truncated = _truncated_count(entry, entry_label, problems)
        if truncated > 0:
            level_counts = _truncated_level_counts(
                entry, truncated, entry_label, problems
            )
            if (
                level_counts is None
                or level_counts["warning"] > 0
                or level_counts["error"] > 0
            ):
                degraded += 1
            continue
        if (
            level.strip().lower() == "error"
            or (
                level.strip().lower() == "warning"
                and (
                    "degraded" in lowered
                    or "caller fan-out traversal incomplete" in lowered
                    or "trace timeout" in lowered
                )
            )
        ):
            degraded += 1
    return degraded


def _require_empty_string_list(
    value: Any, field: str, label: str, problems: list[str]
) -> None:
    if not isinstance(value, list) or value:
        problems.append(f"{label}:{field}=nonempty_or_invalid")


def _language_count(
    languages: dict[str, Any], names: tuple[str, ...], label: str, problems: list[str]
) -> int:
    total = 0
    for name in names:
        value = languages.get(name, 0)
        if type(value) is not int or value < 0:
            problems.append(f"{label}:files_by_language.{name}=invalid")
            continue
        total += value
    return total


def _go_memory_receipt_lossy_count(
    block: dict[str, Any], label: str, problems: list[str]
) -> int | None:
    """Count memory-partition receipts that LOST coverage; None if malformed.

    EF-S5-4. A memory-partitioned Go module reports two independent axes:

    * **coverage** — did every package get analyzed?
    * **attribution** — did the whole-program proofs survive the partition
      boundary? (They never do. That loss is real, reported, and not fatal.)

    Partitioning always costs attribution and only sometimes costs coverage, so
    the presence of a receipt says nothing about module health on its own.
    Conflating the two is what wrote ``_FAILED`` on round1050 shard S2 and
    round1049 shard S21 with every scan in them complete: external-secrets
    analyzed 23 of 23 packages, skipped none, and was reported degraded.

    This reads the coverage axis straight off the receipt counters. The caller
    requires the health taxonomy to agree with it in BOTH directions, so neither
    a producer that hides a real loss behind "healthy" nor one that invents a
    loss over a complete run can pass the gate.
    """
    entries = block.get("memory_limited_modules")
    if entries is None:
        return 0
    if not isinstance(entries, list) or not entries:
        problems.append(f"{label}:memory_limited_modules=invalid")
        return None
    lossy = 0
    for index, entry in enumerate(entries):
        if not isinstance(entry, dict):
            problems.append(f"{label}:memory_limited_modules[{index}]=invalid")
            return None
        completed = entry.get("packages_completed")
        total = entry.get("packages_total")
        skipped = entry.get("packages_skipped_memory")
        if (
            not isinstance(completed, int)
            or isinstance(completed, bool)
            or not isinstance(total, int)
            or isinstance(total, bool)
            or total <= 0
            or completed < 0
            or completed > total
            or not isinstance(skipped, list)
            or not all(isinstance(name, str) and name for name in skipped)
            or completed + len(skipped) > total
        ):
            problems.append(
                f"{label}:memory_limited_modules[{index}]=incoherent"
            )
            return None
        if completed < total or skipped:
            lossy += 1
    return lossy


def _go_partition_plan_gap_count(
    block: dict[str, Any], label: str, problems: list[str]
) -> int | None:
    """Count coherent complete-plan receipts that omit workspace modules."""
    entries = block.get("memory_limited_modules")
    if entries is None:
        return 0
    if not isinstance(entries, list) or not entries:
        problems.append(f"{label}:memory_limited_modules=invalid")
        return None
    count = 0
    for index, entry in enumerate(entries):
        if not isinstance(entry, dict):
            problems.append(f"{label}:memory_limited_modules[{index}]=invalid")
            return None
        omitted = entry.get("partition_plan_omitted_metric_modules")
        if omitted is None:
            continue
        completed = entry.get("packages_completed")
        total = entry.get("packages_total")
        skipped = entry.get("packages_skipped_memory")
        if (
            not isinstance(omitted, list)
            or not omitted
            or not all(
                isinstance(name, str)
                and name
                and not name.startswith(("/", "../"))
                and "\x00" not in name
                for name in omitted
            )
            or omitted != sorted(set(omitted))
            or completed != total
            or bool(skipped)
        ):
            problems.append(
                f"{label}:memory_limited_modules[{index}]=invalid_partition_plan_gap"
            )
            return None
        count += 1
    return count


def _go_inventory_incomplete_count(
    block: dict[str, Any], label: str, problems: list[str]
) -> int | None:
    """Count typed nested-module inventories that cannot prove completeness."""
    entries = block.get("inventory_incomplete_modules")
    if entries is None:
        return 0
    if not isinstance(entries, list) or not entries:
        problems.append(f"{label}:inventory_incomplete_modules=invalid")
        return None
    allowed = {"depth_limit", "module_limit", "walk_error"}
    modules: set[str] = set()
    for index, entry in enumerate(entries):
        if not isinstance(entry, dict):
            problems.append(f"{label}:inventory_incomplete_modules[{index}]=invalid")
            return None
        module = entry.get("module_root")
        reasons = entry.get("inventory_incomplete_reasons")
        if (
            entry.get("inventory_incomplete") is not True
            or not isinstance(module, str)
            or not module
            or module in modules
            or not isinstance(reasons, list)
            or not reasons
            or not all(isinstance(reason, str) and reason in allowed for reason in reasons)
            or reasons != sorted(set(reasons))
        ):
            problems.append(
                f"{label}:inventory_incomplete_modules[{index}]=incoherent"
            )
            return None
        modules.add(module)
    return len(entries)


def _go_partition_inventory_overlap(
    block: dict[str, Any], label: str, problems: list[str]
) -> int | None:
    """Count plan gaps whose same module already claims inventory loss.

    ``health_status`` is exclusive per module, while these two source receipts
    can coexist. Only an exact, unique module-root match may share its one
    inventory-incomplete health claim; both receipts remain in the report.
    """
    memory_entries = block.get("memory_limited_modules", [])
    inventory_entries = block.get("inventory_incomplete_modules", [])
    if not isinstance(memory_entries, list) or not isinstance(inventory_entries, list):
        problems.append(f"{label}:partition_inventory_overlap=invalid_collection")
        return None

    def valid_root(root: Any) -> bool:
        return (
            isinstance(root, str)
            and root.startswith("/")
            and "\x00" not in root
            and os.path.normpath(root) == root
        )

    inventory_by_root: dict[str, dict[str, Any]] = {}
    for index, entry in enumerate(inventory_entries):
        if not isinstance(entry, dict) or not valid_root(entry.get("module_root")):
            problems.append(f"{label}:inventory_incomplete_modules[{index}]=invalid_root")
            return None
        root = entry["module_root"]
        if root in inventory_by_root:
            problems.append(f"{label}:inventory_incomplete_modules[{index}]=duplicate_root")
            return None
        inventory_by_root[root] = entry

    overlap = 0
    seen_memory_roots: set[str] = set()
    for index, entry in enumerate(memory_entries):
        if not isinstance(entry, dict):
            problems.append(f"{label}:memory_limited_modules[{index}]=invalid")
            return None
        root = entry.get("module_root")
        has_plan_gap = "partition_plan_omitted_metric_modules" in entry
        has_inventory_gap = entry.get("inventory_incomplete") is True
        if root is not None:
            if not valid_root(root) or root in seen_memory_roots:
                problems.append(f"{label}:memory_limited_modules[{index}]=invalid_or_duplicate_root")
                return None
            seen_memory_roots.add(root)
        if not (has_plan_gap or has_inventory_gap):
            continue
        if not isinstance(root, str) or not valid_root(root):
            problems.append(f"{label}:memory_limited_modules[{index}]=invalid_or_duplicate_root")
            return None
        inventory = inventory_by_root.get(root)
        if has_inventory_gap != (inventory is not None) or (
            inventory is not None
            and entry.get("inventory_incomplete_reasons")
            != inventory.get("inventory_incomplete_reasons")
        ):
            problems.append(f"{label}:memory_limited_modules[{index}]=inventory_receipt_mismatch")
            return None
        if has_plan_gap and inventory is not None:
            overlap += 1
    return overlap


def _coherent_upstream_type_broken_count(
    block: dict[str, Any], label: str, problems: list[str]
) -> int:
    """Count coherent ``upstream_type_broken_modules`` proof entries.

    Every incoherent entry records a problem (fail-closed): a near-miss proof
    can never silently reduce to "fewer allowed units".
    """
    raw = block.get("upstream_type_broken_modules")
    if raw is None:
        return 0
    if not isinstance(raw, list):
        problems.append(f"{label}:upstream_type_broken_modules=invalid")
        return 0
    coherent = 0
    seen_roots: set[str] = set()
    for index, entry in enumerate(raw):
        if (
            isinstance(entry, dict)
            and isinstance(entry.get("module_root"), str)
            and entry["module_root"].strip()
            and entry["module_root"] not in seen_roots
            and entry.get("download_all_ok") is True
            and type(entry.get("production_type_error_packages")) is int
            and entry["production_type_error_packages"] > 0
            and isinstance(entry.get("exemplar"), str)
            and entry["exemplar"].strip()
        ):
            seen_roots.add(entry["module_root"])
            coherent += 1
        else:
            problems.append(
                f"{label}:upstream_type_broken_modules[{index}]=incoherent"
            )
    return coherent


def _coherent_generated_sources_absent_count(
    block: dict[str, Any], label: str, problems: list[str]
) -> int:
    """Count coherent ``generated_sources_absent_modules`` proof entries.

    Same near-miss discipline as the upstream counter, plus the class's
    ``proof_kind`` field (which positive rule fired) must be nonempty.
    """
    raw = block.get("generated_sources_absent_modules")
    if raw is None:
        return 0
    if not isinstance(raw, list):
        problems.append(f"{label}:generated_sources_absent_modules=invalid")
        return 0
    coherent = 0
    seen_roots: set[str] = set()
    for index, entry in enumerate(raw):
        if (
            isinstance(entry, dict)
            and isinstance(entry.get("module_root"), str)
            and entry["module_root"].strip()
            and entry["module_root"] not in seen_roots
            and entry.get("download_all_ok") is True
            and type(entry.get("production_type_error_packages")) is int
            and entry["production_type_error_packages"] > 0
            and isinstance(entry.get("exemplar"), str)
            and entry["exemplar"].strip()
            and isinstance(entry.get("proof_kind"), str)
            and entry["proof_kind"].strip()
        ):
            seen_roots.add(entry["module_root"])
            coherent += 1
        else:
            problems.append(
                f"{label}:generated_sources_absent_modules[{index}]=incoherent"
            )
    return coherent


def _coherent_source_coverage_gap_entries(
    block: dict[str, Any], label: str, problems: list[str]
) -> list[dict[str, Any]]:
    """Return the coherent ``source_coverage_gap_modules`` proof entries.

    The coherence rule for the source-coverage receipt, held to the same
    near-miss discipline as ``_coherent_generated_sources_absent_count`` and
    ``_coherent_production_analysis_failure_attributed_proofs``: every claimed
    unit must carry a coherent proof entry, and any near-miss stays UNHEALTHY.

    A coherent entry states the loss completely and cannot contradict itself:

    * exact key set, non-empty unique ``module_root``;
    * ``health_class`` is one of the four allowed degradation classes (a module
      that kept its own class under ruling B is listed here too, so the
      consumer can tell the two populations apart);
    * ``omitted_source_body_packages`` > 0, within the producer cap;
    * exactly one unit per omitted package — ``len(units)`` must EQUAL the
      counter, so a truncated list can never pass;
    * every unit has the exact key set, a non-empty unique package name,
      ``declared_bodies`` > 0, and an ``attribution`` from the closed set;
    * ``sum(declared_bodies) == omitted_source_function_bodies`` — the counter
      and the itemization cannot disagree.
    """
    raw = block.get("source_coverage_gap_modules")
    if raw is None:
        return []
    if not isinstance(raw, list):
        problems.append(f"{label}:source_coverage_gap_modules=invalid")
        return []
    coherent: list[dict[str, Any]] = []
    seen_roots: set[str] = set()
    for index, entry in enumerate(raw):
        entry_label = f"{label}:source_coverage_gap_modules[{index}]"
        if not isinstance(entry, dict) or set(entry) != _GO_SOURCE_COVERAGE_ENTRY_KEYS:
            problems.append(f"{entry_label}=incoherent")
            continue
        root = entry.get("module_root")
        packages_omitted = entry.get("omitted_source_body_packages")
        bodies_omitted = entry.get("omitted_source_function_bodies")
        units = entry.get("units")
        if not (
            isinstance(root, str)
            and bool(root.strip())
            and root not in seen_roots
            and entry.get("health_class") in _ALLOWED_GO_DEGRADED_STATUSES
            and type(packages_omitted) is int
            and packages_omitted > 0
            and packages_omitted <= _GO_SOURCE_COVERAGE_UNIT_CAP
            and type(bodies_omitted) is int
            and bodies_omitted > 0
            and isinstance(units, list)
            and len(units) == packages_omitted
        ):
            problems.append(f"{entry_label}=incoherent")
            continue
        units_valid = True
        declared_total = 0
        seen_packages: set[str] = set()
        local_constraint_units = 0
        local_constraint_errors = 0
        for unit_index, unit in enumerate(units):
            unit_label = f"{entry_label}.units[{unit_index}]"
            if not isinstance(unit, dict):
                problems.append(f"{unit_label}=incoherent")
                units_valid = False
                continue
            local_constraint = (
                unit.get("attribution") == _GO_SOURCE_COVERAGE_LOCAL_CONSTRAINT
            )
            keys = (
                _GO_SOURCE_COVERAGE_LOCAL_CONSTRAINT_KEYS
                if local_constraint else _GO_SOURCE_COVERAGE_UNIT_KEYS
            )
            if set(unit) != keys:
                problems.append(f"{unit_label}=incoherent")
                units_valid = False
                continue
            if local_constraint:
                errors = unit.get("local_type_errors")
                proof = unit.get("constraint_proof")
                if not (
                    type(errors) is int
                    and errors > 0
                    and isinstance(proof, str)
                    and bool(proof.strip())
                    and len(proof) <= 2048
                    and "\x00" not in proof
                    and proof.startswith((
                        "cgo-dep:", "cgo:", "goos:", "constraint:", "tag-collapse:",
                    ))
                ):
                    problems.append(f"{unit_label}=constraint_proof_invalid")
                    units_valid = False
                    continue
                local_constraint_units += 1
                local_constraint_errors += errors
            package = unit.get("package")
            declared = unit.get("declared_bodies")
            if not (
                isinstance(package, str)
                and bool(package.strip())
                and "\x00" not in package
                and package not in seen_packages
                and type(declared) is int
                and declared > 0
                and unit.get("attribution") in _GO_SOURCE_COVERAGE_ATTRIBUTIONS
            ):
                problems.append(f"{unit_label}=incoherent")
                units_valid = False
                continue
            seen_packages.add(package)
            declared_total += declared
        if not units_valid:
            continue
        if declared_total != bodies_omitted:
            problems.append(f"{entry_label}=body_count_mismatch")
            continue
        if local_constraint_units and (
            _count(block, "type_error_constraint_excluded_packages", label, problems)
            < local_constraint_units
            or _count(block, "type_check_errors", label, problems)
            < local_constraint_errors
        ):
            problems.append(f"{entry_label}=constraint_counters_mismatch")
            continue
        seen_roots.add(root)
        coherent.append(entry)
    return coherent


def _go_attributed_proof_tuple(entry: dict[str, Any]) -> tuple[Any, ...]:
    # One canonical string keeps malformed warning-side values comparable
    # without ever raising TypeError while sorting unlike Python types. The
    # coherent proof side is still exact-type validated before it reaches here.
    return (json.dumps(entry, sort_keys=True, separators=(",", ":"), default=str),)


def _coherent_production_analysis_failure_attributed_proofs(
    block: dict[str, Any], label: str, problems: list[str]
) -> list[dict[str, Any]]:
    raw = block.get("production_analysis_failure_attributed_modules")
    if raw is None:
        return []
    if not isinstance(raw, list):
        problems.append(
            f"{label}:production_analysis_failure_attributed_modules=invalid"
        )
        return []
    coherent: list[dict[str, Any]] = []
    seen_roots: set[str] = set()
    expected_keys = {
        "module_root",
        "download_all_ok",
        "production_failure_count",
        "attributed_failure_count",
        "unattributed_failure_count",
        "failures",
    }
    for index, entry in enumerate(raw):
        entry_label = (
            f"{label}:production_analysis_failure_attributed_modules[{index}]"
        )
        if not isinstance(entry, dict) or set(entry) != expected_keys:
            problems.append(f"{entry_label}=incoherent")
            continue
        root = entry.get("module_root")
        total = entry.get("production_failure_count")
        attributed = entry.get("attributed_failure_count")
        unattributed = entry.get("unattributed_failure_count")
        failures = entry.get("failures")
        valid = (
            isinstance(root, str)
            and bool(root.strip())
            and root not in seen_roots
            and entry.get("download_all_ok") is True
            and type(total) is int
            and total > 0
            and type(attributed) is int
            and attributed == total
            and type(unattributed) is int
            and unattributed == 0
            and isinstance(failures, list)
            and len(failures) == total
            and total <= _GO_ATTRIBUTED_RECEIPT_CAP
        )
        if not valid:
            problems.append(f"{entry_label}=incoherent")
            continue
        assert isinstance(failures, list)
        failures_valid = True
        for failure_index, failure in enumerate(failures):
            failure_label = f"{entry_label}.failures[{failure_index}]"
            if not isinstance(failure, dict) or set(failure) != _GO_ATTRIBUTED_FAILURE_KEYS:
                problems.append(f"{failure_label}=incoherent")
                failures_valid = False
                continue
            error_class = failure.get("error_class")
            proof_kind = failure.get("proof_kind")
            strings_valid = all(
                isinstance(failure.get(key), str)
                and bool(failure[key].strip())
                and "\x00" not in failure[key]
                for key in (
                    "package",
                    "go_error_kind",
                    "error_line",
                    "proof_kind",
                    "proof_detail",
                )
            )
            expected_go_kinds = {
                "list-error": "list",
                "parse-error": "parse",
                "type-error": "type",
            }
            if not (
                type(failure.get("failure_index")) is int
                and failure["failure_index"] == failure_index
                and error_class in _GO_ATTRIBUTED_CLASSES
                and proof_kind in _GO_ATTRIBUTED_PROOF_KINDS.get(error_class, set())
                and failure.get("go_error_kind") in {"list", "parse", "type"}
                and (
                    error_class not in expected_go_kinds
                    or failure.get("go_error_kind") == expected_go_kinds[error_class]
                )
                and strings_valid
            ):
                problems.append(f"{failure_label}=incoherent")
                failures_valid = False
        if not failures_valid:
            continue
        seen_roots.add(str(root))
        coherent.append(entry)
    return coherent


def _coherent_java_allowed_counts(
    block: dict[str, Any], label: str, problems: list[str]
) -> tuple[
    dict[str, int],
    list[tuple[str, str, str, str]],
    list[dict[str, Any]],
    list[dict[str, Any]],
]:
    """Count coherent ``allowed_degraded_projects`` proof entries per class.

    Incoherent entries record a problem (fail-closed near-miss handling).
    """
    counts = {status: 0 for status in _ALLOWED_JAVA_DEGRADED_STATUSES}
    ruled_toolchain_proofs: list[tuple[str, str, str, str]] = []
    attributed_proofs: list[dict[str, Any]] = []
    coherent_proofs: list[dict[str, Any]] = []
    raw = block.get("allowed_degraded_projects")
    if raw is None:
        return counts, ruled_toolchain_proofs, attributed_proofs, coherent_proofs
    if not isinstance(raw, list):
        problems.append(f"{label}:allowed_degraded_projects=invalid")
        return counts, ruled_toolchain_proofs, attributed_proofs, coherent_proofs
    seen: set[str] = set()
    for index, entry in enumerate(raw):
        entry_label = f"{label}:allowed_degraded_projects[{index}]"
        if not isinstance(entry, dict):
            problems.append(f"{entry_label}=incoherent")
            continue
        project = entry.get("project")
        status_class = entry.get("class")
        if (
            not isinstance(project, str)
            or not project.strip()
            or status_class not in _ALLOWED_JAVA_DEGRADED_STATUSES
            or project in seen
        ):
            problems.append(f"{entry_label}=incoherent")
            continue
        if status_class in {
            "partial_classpath_attributed",
            "partial_recovered_attributed",
        }:
            expected_keys = {
                "project",
                "class",
                "base_status",
                "source_files",
                "binding_files_total",
                "binding_files_resolved",
                "binding_files_full",
                "binding_files_source_only",
                "binding_files_no_binding",
                "binding_files_skipped",
                "sink_sites",
                "sink_sites_bound",
                "jdt_no_binding_fallback_files",
                "jdt_skipped_files",
                "resolver_attempts_total",
                "resolver_outcomes",
            }
            integer_keys = expected_keys - {
                "project", "class", "base_status", "resolver_outcomes"
            }
            outcomes = entry.get("resolver_outcomes")
            resolver_names: list[str] = []
            outcomes_ok = isinstance(outcomes, list)
            if isinstance(outcomes, list):
                for outcome in outcomes:
                    if not (
                        isinstance(outcome, dict)
                        and set(outcome)
                        == {"resolver", "complete", "artifact_count", "failure_kinds"}
                        and outcome.get("resolver")
                        in {"maven", "gradle", "bazel_aquery"}
                        and type(outcome.get("complete")) is bool
                        and type(outcome.get("artifact_count")) is int
                        and outcome["artifact_count"] >= 0
                        and isinstance(outcome.get("failure_kinds"), list)
                        and outcome["failure_kinds"]
                        == sorted(set(outcome["failure_kinds"]))
                        and all(
                            kind in {"partial_classpath", "dependency_timeout"}
                            for kind in outcome["failure_kinds"]
                        )
                        and (outcome["complete"] is True)
                        == (len(outcome["failure_kinds"]) == 0)
                    ):
                        outcomes_ok = False
                        break
                    resolver_names.append(str(outcome["resolver"]))
            expected_base = (
                "partial_classpath"
                if status_class == "partial_classpath_attributed"
                else "partial_recovered"
            )
            proof_ok = (
                set(entry) == expected_keys
                and entry.get("base_status") == expected_base
                and all(type(entry.get(key)) is int and entry[key] >= 0 for key in integer_keys)
                and entry["source_files"] == entry["binding_files_total"]
                and entry["binding_files_resolved"]
                == entry["binding_files_full"] + entry["binding_files_source_only"]
                and entry["binding_files_total"]
                == entry["binding_files_full"]
                + entry["binding_files_source_only"]
                + entry["binding_files_no_binding"]
                + entry["binding_files_skipped"]
                and entry["sink_sites_bound"] <= entry["sink_sites"]
                and entry["jdt_no_binding_fallback_files"]
                == entry["binding_files_no_binding"]
                and entry["jdt_skipped_files"] == entry["binding_files_skipped"]
                and outcomes_ok
                and len(resolver_names) == len(set(resolver_names))
                and entry["resolver_attempts_total"] == len(resolver_names)
                and bool(
                    entry["binding_files_source_only"]
                    or entry["binding_files_no_binding"]
                    or entry["binding_files_skipped"]
                    or entry["sink_sites_bound"] < entry["sink_sites"]
                    or any(not outcome["complete"] for outcome in outcomes or [])
                )
            )
        elif status_class == "reactor_unresolvable_cold_host":
            failed_time = entry.get("failed_time_s")
            proof_ok = (
                type(entry.get("resolver_attempts")) is int
                and entry["resolver_attempts"] > 0
                and isinstance(failed_time, (int, float))
                and not isinstance(failed_time, bool)
                and failed_time > 0
                and entry.get("caps_hit") is True
                and type(entry.get("partial_entries")) is int
                and entry["partial_entries"] >= 0
            )
        else:
            build_system = entry.get("build_system")
            requirement_evidence = entry.get("requirement_evidence")
            host_jdk = entry.get("host_jdk")
            proof_ok = (
                build_system in _JAVA_TOOLCHAIN_BUILD_SYSTEMS
                and isinstance(requirement_evidence, str)
                and requirement_evidence.strip()
                and isinstance(host_jdk, str)
                and host_jdk.strip()
            )
        if not proof_ok:
            problems.append(f"{entry_label}=incoherent")
            continue
        seen.add(project)
        counts[status_class] += 1
        coherent_proofs.append(entry)
        if status_class in {
            "partial_classpath_attributed",
            "partial_recovered_attributed",
        }:
            attributed_proofs.append(entry)
        if (
            status_class == "build_toolchain_unavailable"
            and entry["build_system"] in _RULED_JAVA_TOOLCHAIN_BUILD_SYSTEMS
        ):
            ruled_toolchain_proofs.append(
                (
                    project,
                    entry["build_system"],
                    entry["requirement_evidence"],
                    entry["host_jdk"],
                )
            )
    return counts, ruled_toolchain_proofs, attributed_proofs, coherent_proofs


def _csharp_projectless_receipt_count(
    block: dict[str, Any], label: str, problems: list[str]
) -> int:
    raw = block.get("projectless_analysis_receipts")
    if raw is None:
        return 0
    if not isinstance(raw, list):
        problems.append(f"{label}:projectless_analysis_receipts=invalid")
        return 0
    coherent = 0
    seen: set[str] = set()
    for index, entry in enumerate(raw):
        if (
            isinstance(entry, dict)
            and isinstance(entry.get("project"), str)
            and entry["project"].strip()
            and entry["project"] not in seen
            and entry.get("class") == "not_applicable_no_project_root"
            and type(entry.get("helper_schema_version")) is int
            and entry["helper_schema_version"]
            in _CSHARP_RECEIPT_SCHEMA_VERSIONS
            and entry.get("analysis_attempted") is True
            and type(entry.get("process_returncode")) is int
            and entry["process_returncode"] == 0
            and entry.get("envelope_received") is True
            and entry.get("analysis_completed") is True
            and entry.get("analysis_mode") == "single_file"
            and entry.get("analysis_status") == "ok"
            and type(entry.get("source_files")) is int
            and entry["source_files"] == 1
            and type(entry.get("source_files_total")) is int
            and entry["source_files_total"] == 1
            and type(entry.get("source_files_omitted")) is int
            and entry["source_files_omitted"] == 0
            and entry.get("source_cap_applied") is False
            and type(entry.get("project_files_total")) is int
            and entry["project_files_total"] == 0
            and type(entry.get("project_files_omitted")) is int
            and entry["project_files_omitted"] == 0
            and entry.get("project_cap_applied") is False
            and entry.get("degradation_reason") is None
            and entry.get("timed_out_at_phase") is None
            and entry.get("panic_recovered") is False
            and type(entry.get("raw_findings")) is int
            and entry["raw_findings"] >= 0
            and type(entry.get("filtered_findings")) is int
            and entry["filtered_findings"] == entry["raw_findings"]
        ):
            seen.add(entry["project"])
            coherent += 1
        else:
            problems.append(
                f"{label}:projectless_analysis_receipts[{index}]=incoherent"
            )
    return coherent


def _csharp_recovery_receipt_tuple(
    entry: dict[str, Any], *, class_field: str
) -> tuple[Any, ...]:
    return (
        entry.get("project"),
        entry.get(class_field),
        entry.get("helper_schema_version"),
        entry.get("analysis_attempted"),
        entry.get("process_returncode"),
        entry.get("envelope_received"),
        entry.get("analysis_completed"),
        entry.get("analysis_mode"),
        entry.get("analysis_status"),
        entry.get("degradation_reason"),
        entry.get("source_files"),
        entry.get("source_files_total"),
        entry.get("source_files_omitted"),
        entry.get("source_cap_applied"),
        entry.get("project_files_total"),
        entry.get("project_files_omitted"),
        entry.get("project_cap_applied"),
        entry.get("timed_out_at_phase"),
        entry.get("panic_recovered"),
        entry.get("raw_findings"),
        entry.get("filtered_findings"),
        entry.get("coverage_warning"),
    )


def _csharp_allowed_recovery_proofs(
    block: dict[str, Any], label: str, problems: list[str]
) -> list[tuple[Any, ...]]:
    raw = block.get("allowed_degraded_projects")
    if raw is None:
        return []
    if not isinstance(raw, list):
        problems.append(f"{label}:allowed_degraded_projects=invalid")
        return []
    proofs: list[tuple[Any, ...]] = []
    seen: set[str] = set()
    for index, entry in enumerate(raw):
        if not isinstance(entry, dict):
            problems.append(f"{label}:allowed_degraded_projects[{index}]=incoherent")
            continue
        if entry.get("class") == "degraded_build_attributed":
            continue
        project = entry.get("project")
        source_files = entry.get("source_files")
        source_files_total = entry.get("source_files_total")
        source_files_omitted = entry.get("source_files_omitted")
        project_files_total = entry.get("project_files_total")
        project_files_omitted = entry.get("project_files_omitted")
        raw_findings = entry.get("raw_findings")
        filtered_findings = entry.get("filtered_findings")
        coverage_warning = entry.get("coverage_warning")
        coverage_match = (
            _CSHARP_COVERAGE_WARNING_RE.fullmatch(coverage_warning)
            if isinstance(coverage_warning, str)
            else None
        )
        coherent = (
            isinstance(project, str)
            and project.strip()
            and project not in seen
            and entry.get("class") == "complete_present_source_adhoc"
            and type(entry.get("helper_schema_version")) is int
            and entry["helper_schema_version"]
            in _CSHARP_RECEIPT_SCHEMA_VERSIONS
            and entry.get("analysis_attempted") is True
            and type(entry.get("process_returncode")) is int
            and entry["process_returncode"] == 0
            and entry.get("envelope_received") is True
            and entry.get("analysis_completed") is False
            and entry.get("analysis_mode") in {"adhoc", "mixed"}
            and entry.get("analysis_status") == "degraded"
            and entry.get("degradation_reason") in _ALLOWED_CSHARP_ADHOC_REASONS
            and type(source_files) is int
            and source_files > 0
            and type(source_files_total) is int
            and source_files_total == source_files
            and type(source_files_omitted) is int
            and source_files_omitted == 0
            and entry.get("source_cap_applied") is False
            and type(project_files_total) is int
            and project_files_total >= 0
            and type(project_files_omitted) is int
            and project_files_omitted == 0
            and entry.get("project_cap_applied") is False
            and entry.get("timed_out_at_phase") is None
            and entry.get("panic_recovered") is False
            and type(raw_findings) is int
            and raw_findings >= 0
            and type(filtered_findings) is int
            and filtered_findings == raw_findings
            and coverage_match is not None
            and coverage_match.group("mode") == entry.get("analysis_mode")
            and coverage_match.group("reason") == entry.get("degradation_reason")
            and int(coverage_match.group("source_total")) == source_files_total
            and int(coverage_match.group("source_omitted")) == source_files_omitted
            and int(coverage_match.group("project_total")) == project_files_total
            and int(coverage_match.group("project_omitted"))
            == project_files_omitted
        )
        if not coherent:
            problems.append(f"{label}:allowed_degraded_projects[{index}]=incoherent")
            continue
        project_name = str(project)
        seen.add(project_name)
        proofs.append(_csharp_recovery_receipt_tuple(entry, class_field="class"))
    return proofs


def _csharp_degraded_build_receipt_tuple(
    entry: dict[str, Any], *, class_field: str
) -> tuple[Any, ...]:
    failures = entry.get("failures")
    canonical_failures = json.dumps(
        failures, sort_keys=True, separators=(",", ":"), default=str
    )
    return (
        entry.get("project"),
        entry.get(class_field),
        entry.get("helper_schema_version"),
        entry.get("analysis_attempted"),
        entry.get("process_returncode"),
        entry.get("envelope_received"),
        entry.get("analysis_completed"),
        entry.get("analysis_mode"),
        entry.get("analysis_status"),
        entry.get("source_files"),
        entry.get("source_files_total"),
        entry.get("source_files_omitted"),
        entry.get("source_cap_applied"),
        entry.get("project_files_total"),
        entry.get("project_files_omitted"),
        entry.get("project_cap_applied"),
        entry.get("timed_out_at_phase"),
        entry.get("panic_recovered"),
        entry.get("raw_findings"),
        entry.get("filtered_findings"),
        entry.get("workspace_failures_total"),
        canonical_failures,
    )


def _csharp_degraded_build_proofs(
    block: dict[str, Any], label: str, problems: list[str]
) -> list[tuple[Any, ...]]:
    raw = block.get("allowed_degraded_projects")
    if raw is None:
        return []
    if not isinstance(raw, list):
        return []
    proofs: list[tuple[Any, ...]] = []
    seen: set[str] = set()
    for index, entry in enumerate(raw):
        if not isinstance(entry, dict):
            continue
        if entry.get("class") == "complete_present_source_adhoc":
            continue
        project = entry.get("project")
        failures = entry.get("failures")
        total = entry.get("workspace_failures_total")
        coherent_failures = (
            isinstance(failures, list)
            and type(total) is int
            and total > 0
            and len(failures) == total
            and all(
                isinstance(row, dict)
                # failures[] entries may carry an ADDITIVE
                # ``persisted_error_class`` field (cs_scanner.py's own,
                # already-computed classification for this diagnostic,
                # stamped for diagnostic/human purposes only — see the
                # FINAL DESIGN RULING comment below _csharp_degraded_build_proofs:
                # this validator never reads the field for any pass/fail
                # decision, single-accounting at emission means there is
                # nothing left to forgive). Older-schema reports never have
                # it; accept EITHER shape, but if present it must be a
                # string (fail-closed on a malformed/foreign value, never
                # silently ignored — a receipt with a garbage value in this
                # field is still an incoherent receipt).
                and set(row) - {"persisted_error_class"}
                == {"project_path", "failure_kind", "native_diagnostic"}
                and ("persisted_error_class" not in row or isinstance(row["persisted_error_class"], str))
                and row.get("project_path") == project
                and row.get("failure_kind") in _CSHARP_DEGRADED_BUILD_FAILURE_KINDS
                and isinstance(row.get("native_diagnostic"), str)
                and bool(row["native_diagnostic"].strip())
                and "\x00" not in row["native_diagnostic"]
                for row in failures
            )
            and len(
                {
                    (
                        row["project_path"],
                        row["failure_kind"],
                        row["native_diagnostic"],
                    )
                    for row in failures
                }
            )
            == len(failures)
        )
        coherent = (
            isinstance(project, str)
            and bool(project.strip())
            and project not in seen
            and entry.get("class") == "degraded_build_attributed"
            and type(entry.get("helper_schema_version")) is int
            and entry["helper_schema_version"]
            in _CSHARP_RECEIPT_SCHEMA_VERSIONS
            and entry.get("analysis_attempted") is True
            and type(entry.get("process_returncode")) is int
            and entry["process_returncode"] == 0
            and entry.get("envelope_received") is True
            and entry.get("analysis_completed") is True
            and entry.get("analysis_mode") == "msbuild"
            and entry.get("analysis_status") == "ok"
            and type(entry.get("source_files")) is int
            and entry["source_files"] > 0
            and type(entry.get("source_files_total")) is int
            and entry["source_files_total"] == entry["source_files"]
            and type(entry.get("source_files_omitted")) is int
            and entry["source_files_omitted"] == 0
            and entry.get("source_cap_applied") is False
            and type(entry.get("project_files_total")) is int
            and entry["project_files_total"] >= 0
            and type(entry.get("project_files_omitted")) is int
            and entry["project_files_omitted"] == 0
            and entry.get("project_cap_applied") is False
            and entry.get("timed_out_at_phase") is None
            and entry.get("panic_recovered") is False
            and type(entry.get("raw_findings")) is int
            and entry["raw_findings"] >= 0
            and type(entry.get("filtered_findings")) is int
            and entry["filtered_findings"] == entry["raw_findings"]
            and coherent_failures
        )
        if not coherent:
            problems.append(f"{label}:allowed_degraded_projects[{index}]=incoherent")
            continue
        seen.add(str(project))
        proofs.append(_csharp_degraded_build_receipt_tuple(entry, class_field="class"))
    return proofs


# AD-review FINAL DESIGN RULING (post rounds 1-4 — BLOCKED 3a759fec2,
# d8d2714b4, 8472d2b67, 4cab756de; round 4's Attack E forged an unbounded
# persisted_error_class value and got it trusted, since the validator only
# type-checked the field, never verified its PROVENANCE). Four rounds each
# tried to give the validator's "forgive an attributed unit's own
# diagnostic" concept SOME knowledge of producer classification — a pooled
# scalar (Attack B), a per-kind table (Attack C), a "byte-for-byte" mirror
# of one function missing its position in the classification cascade
# (Attack D), and finally reading a recorded-but-unverified field (Attack
# E). The ruling: the validator budget concept is DELETED. There is no
# forgiveness of ANY kind here, ever again — every check below is exact.
#
# The fix moves ENTIRELY to the producer (cs_scanner.py): single-accounting
# at emission. A diagnostic covered by a coherent degraded_build_attributed
# receipt is EXCLUDED from the summary's ambient error_classes tally at the
# moment cs_scanner.py builds it (``_cs_error_classes`` /
# ``_cs_receipt_covered_diagnostic_messages``) — the event lives in the
# receipt (``allowed_degraded_projects[].failures[]``) ONLY, never ALSO in
# ``error_classes``. There is nothing left for the validator to forgive,
# because the double-count that needed forgiving never reaches the report
# in the first place. The validator does not need to trust anything the
# producer "says" about a classification — it only ever needs to trust
# that a diagnostic is not counted twice, a structural (not
# classification-cascade) property it can verify by exact-count comparison
# alone (``degraded_build_attributed_error_mismatch``,
# ``workspace_failures_total`` equality, ``status_breakdown_unhealthy``).
#
# Because this is a producer-side change, it — like every prior round —
# only affects FRESH scans. Every frozen canary-4/round1036/
# round1036-attempt3 report was scanned with the OLD (double-counting)
# accounting, so error_classes on those artifacts still includes an
# attributed unit's own contribution. durabletask's real, frozen
# ad-canary4/shard-S2 report THEREFORE STILL VALIDATES UNHEALTHY under
# this commit (warning_error_class_mismatch) — the honest verdict for
# frozen history; a fresh scan (canary 5) is the only way to observe
# single-accounting actually closing the gap. runtime and
# ApplicationInsights-dotnet's real, frozen reports needed no forgiveness
# under ANY prior design (empty or otherwise) and remain healthy,
# unaffected. See tests/test_ad_canary4_csharp_mixed_status_and_warning_class.py
# for the schema-simulated fixture proving the producer-side exclusion
# closes durabletask's gap, and the full re-verified attack suite (A-E —
# E is now a pure no-op: the validator does not read persisted_error_class
# for any decision, so forging it changes nothing).
#
# ``persisted_error_class`` itself (cs_scanner.py's own,
# already-computed ``_classify_cs_error_for_scope`` result, stamped per
# failure by ``cs_degraded_build_attributed_receipt``) is KEPT in the
# receipt as diagnostic metadata only — useful for a human or a future
# producer-side consumer to see WHY a diagnostic was excluded, never read
# by this validator for any pass/fail decision. The coherence check below
# still validates its SHAPE when present (type-checked, fail-closed on a
# malformed value) purely so a malformed receipt is still caught as
# incoherent, not because the value is trusted for anything.
#
# ``degraded_build``'s separate, PRE-EXISTING (not introduced by any round
# of this fix chain) count-bound exemption in both call sites below is
# left untouched — it has a similar pooled-scalar shape, but neither
# canary nor the adversarial review exercises it; flagged here as a
# parallel, not-yet-attacked residual for separate follow-up rather than
# folded into this fix.


def _validate_go(
    block: dict[str, Any], label: str, required: bool, problems: list[str]
) -> None:
    if not _require_keys(block, _REQUIRED_GO_KEYS, label, problems):
        return
    analyzed = _count(block, "modules_analyzed", label, problems)
    discovered = _count(block, "modules_discovered", label, problems)
    completed = _count(block, "modules_completed", label, problems)
    not_applicable = _count(block, "modules_not_applicable", label, problems)
    skipped = _count(block, "modules_skipped", label, problems)
    packages_loaded = _count(block, "packages_loaded", label, problems)
    counters = {
        key: _count(block, key, label, problems)
        for key in (
            "modules_with_errors",
            "type_check_failures",
            "trace_timeouts",
            "caller_fanout_incomplete",
            "wrapper_proof_panics",
        )
    }
    modules_degraded = _count(block, "modules_degraded", label, problems)
    degraded_diagnostics = _count(
        block, "degraded_coverage_diagnostics", label, problems
    )
    upstream_coherent = _coherent_upstream_type_broken_count(block, label, problems)
    generated_coherent = _coherent_generated_sources_absent_count(
        block, label, problems
    )
    attributed_proofs = (
        _coherent_production_analysis_failure_attributed_proofs(
            block, label, problems
        )
    )
    attributed_coherent = len(attributed_proofs)
    coverage_receipts = _coherent_source_coverage_gap_entries(
        block, label, problems
    )
    coverage_class_coherent = sum(
        1
        for entry in coverage_receipts
        if entry.get("health_class") == "source_coverage_gap_disclosed"
    )
    health = block["health_status"]
    health_counts = _counter_map(health, "health_status", label, problems)
    health_total = 0
    healthy_modules = 0
    benign_skips = 0
    upstream_claims = 0
    generated_claims = 0
    attributed_claims = 0
    coverage_class_claims = 0
    if not health_counts:
        problems.append(f"{label}:health_status=invalid")
    else:
        for status, raw_count in health_counts.items():
            health_total += raw_count
            if status == "healthy":
                healthy_modules += raw_count
            elif status in _BENIGN_GO_SKIP_STATUSES:
                benign_skips += raw_count
            elif status == "upstream_type_broken":
                upstream_claims += raw_count
            elif status == "generated_sources_absent":
                generated_claims += raw_count
            elif status == "production_analysis_failure_attributed":
                attributed_claims += raw_count
            elif status == "source_coverage_gap_disclosed":
                coverage_class_claims += raw_count
            if status not in (_HEALTHY_GO_STATUSES | _ALLOWED_GO_DEGRADED_STATUSES):
                problems.append(f"{label}:health_status={status}")
    # Allowed-class coherence, PER CLASS: every claimed module needs exactly
    # one coherent proof entry AND its structured warning receipt; a
    # claim/proof/warning count mismatch in any direction is unhealthy.
    if upstream_claims != upstream_coherent:
        problems.append(
            f"{label}:upstream_type_broken_proof_mismatch="
            f"claims:{upstream_claims},proofs:{upstream_coherent}"
        )
    if generated_claims != generated_coherent:
        problems.append(
            f"{label}:generated_sources_absent_proof_mismatch="
            f"claims:{generated_claims},proofs:{generated_coherent}"
        )
    if attributed_claims != attributed_coherent:
        problems.append(
            f"{label}:production_analysis_failure_attributed_proof_mismatch="
            f"claims:{attributed_claims},proofs:{attributed_coherent}"
        )
    if coverage_class_claims != coverage_class_coherent:
        problems.append(
            f"{label}:source_coverage_gap_disclosed_proof_mismatch="
            f"claims:{coverage_class_claims},proofs:{coverage_class_coherent}"
        )
    # EF-S5-4 coverage/attribution cross-check. The producers now report the two
    # axes separately; this is where the consumer holds them to it. Without it
    # the gate would agree with the producer by luck, and a regression that
    # flipped a lossy module to "healthy" would pass a shard with coverage
    # genuinely missing — the round1050 defect inverted.
    memory_lossy = _go_memory_receipt_lossy_count(block, label, problems)
    if memory_lossy is not None:
        claimed_partial = (
            health_counts.get("partial_memory_limit", 0) if health_counts else 0
        )
        if claimed_partial != memory_lossy:
            problems.append(
                f"{label}:memory_coverage_health_mismatch="
                f"receipts_lossy:{memory_lossy},"
                f"partial_memory_limit:{claimed_partial}"
            )
    partition_plan_gaps = _go_partition_plan_gap_count(block, label, problems)
    inventory_gaps = _go_inventory_incomplete_count(block, label, problems)
    # A malformed inventory cannot authorize sharing its health claim with a
    # partition receipt, even if its root string happens to match.
    overlap = (
        _go_partition_inventory_overlap(block, label, problems)
        if inventory_gaps is not None
        else None
    )
    if partition_plan_gaps is not None:
        claimed_plan_gaps = (
            health_counts.get("partition_plan_coverage_gap", 0)
            if health_counts
            else 0
        )
        # An invalid overlap cannot authorize subtracting any plan receipt.
        # Its explicit validation error remains red even if the full plan
        # claim happens to match by coincidence.
        expected_plan_gaps = (
            partition_plan_gaps - overlap if overlap is not None else partition_plan_gaps
        )
        if claimed_plan_gaps != expected_plan_gaps:
            problems.append(
                f"{label}:partition_plan_coverage_health_mismatch="
                f"receipts:{partition_plan_gaps},overlap:{overlap},"
                f"claims:{claimed_plan_gaps}"
            )
    if inventory_gaps is not None:
        claimed_inventory_gaps = (
            health_counts.get("inventory_incomplete", 0) if health_counts else 0
        )
        if claimed_inventory_gaps != inventory_gaps:
            problems.append(
                f"{label}:inventory_coverage_health_mismatch="
                f"receipts:{inventory_gaps},claims:{claimed_inventory_gaps}"
            )
    attributed_warning_proofs: list[dict[str, Any]] = []
    if isinstance(block.get("errors"), list):
        def _warning_count(prefix: str) -> int:
            return sum(
                1
                for entry in block["errors"]
                if isinstance(entry, dict)
                and str(entry.get("level", "")).strip().lower() == "warning"
                and isinstance(entry.get("message"), str)
                and entry["message"].startswith(prefix)
            )
        upstream_warnings = _warning_count(_GO_UPSTREAM_WARNING_PREFIX)
        if upstream_warnings != upstream_claims:
            problems.append(
                f"{label}:upstream_type_broken_warning_mismatch="
                f"claims:{upstream_claims},warnings:{upstream_warnings}"
            )
        generated_warnings = _warning_count(_GO_GENERATED_WARNING_PREFIX)
        if generated_warnings != generated_claims:
            problems.append(
                f"{label}:generated_sources_absent_warning_mismatch="
                f"claims:{generated_claims},warnings:{generated_warnings}"
            )
        for error_index, error_entry in enumerate(block["errors"]):
            if not isinstance(error_entry, dict):
                continue
            marked = (
                error_entry.get("allowed_degradation_class")
                == "production_analysis_failure_attributed"
            )
            prefixed = isinstance(error_entry.get("message"), str) and error_entry[
                "message"
            ].startswith(_GO_ATTRIBUTED_WARNING_PREFIX)
            if not (marked or prefixed):
                continue
            proof = {
                key: error_entry.get(key)
                for key in (
                    "module_root",
                    "download_all_ok",
                    "production_failure_count",
                    "attributed_failure_count",
                    "unattributed_failure_count",
                    "failures",
                )
            }
            total = proof["production_failure_count"]
            expected_message = (
                "Go SSA module production analysis failures attributed ("
                f"{total} failure(s); {proof['unattributed_failure_count']} "
                f"unattributed): {proof['module_root']}"
            )
            expected_scope = (
                f"module:{Path(str(proof['module_root'])).name}"
            )
            if (
                not marked
                or not prefixed
                or str(error_entry.get("level", "")).strip().lower() != "warning"
                or error_entry.get("scope") != expected_scope
                or error_entry.get("message") != expected_message
            ):
                problems.append(
                    f"{label}:errors[{error_index}]="
                    "invalid_attributed_failure_warning"
                )
                continue
            attributed_warning_proofs.append(proof)
    if attributed_claims != len(attributed_warning_proofs):
        problems.append(
            f"{label}:production_analysis_failure_attributed_warning_mismatch="
            f"claims:{attributed_claims},warnings:{len(attributed_warning_proofs)}"
        )
    if sorted(
        _go_attributed_proof_tuple(proof) for proof in attributed_proofs
    ) != sorted(
        _go_attributed_proof_tuple(proof) for proof in attributed_warning_proofs
    ):
        problems.append(
            f"{label}:production_analysis_failure_attributed_warning_proof_mismatch"
        )
    upstream_accepted = (
        upstream_claims if upstream_claims == upstream_coherent else -1
    )
    generated_accepted = (
        generated_claims if generated_claims == generated_coherent else -1
    )
    coverage_accepted = (
        coverage_class_claims
        if coverage_class_claims == coverage_class_coherent
        else -1
    )
    attributed_accepted = (
        attributed_claims
        if (
            attributed_claims == attributed_coherent
            and attributed_claims == len(attributed_warning_proofs)
            and sorted(
                _go_attributed_proof_tuple(proof) for proof in attributed_proofs
            )
            == sorted(
                _go_attributed_proof_tuple(proof)
                for proof in attributed_warning_proofs
            )
        )
        else -1
    )
    allowed_accepted = (
        upstream_accepted
        + generated_accepted
        + attributed_accepted
        + coverage_accepted
        if (
            upstream_accepted >= 0
            and generated_accepted >= 0
            and attributed_accepted >= 0
            and coverage_accepted >= 0
        )
        else -1
    )
    # A receipt entry is only ever emitted for a module that EARNED an allowed
    # class, so the receipt population can never exceed the accepted one. This
    # bounds the discount budget above: without it, surplus receipt entries
    # would license discounting degraded diagnostics that no accepted module
    # produced.
    if len(coverage_receipts) > max(allowed_accepted, 0):
        problems.append(
            f"{label}:source_coverage_gap_receipt_surplus="
            f"receipts:{len(coverage_receipts)},accepted:{max(allowed_accepted, 0)}"
        )
    analysis = block["analysis_status"]
    statuses = [] if analysis in (None, "") else analysis if isinstance(analysis, list) else [analysis]
    allowed_analysis = _HEALTHY_GO_STATUSES | {"ok"}
    if upstream_accepted > 0:
        allowed_analysis = allowed_analysis | {"upstream_type_broken"}
    if generated_accepted > 0:
        allowed_analysis = allowed_analysis | {"generated_sources_absent"}
    if attributed_accepted > 0:
        allowed_analysis = allowed_analysis | {
            "production_analysis_failure_attributed"
        }
    if coverage_accepted > 0:
        allowed_analysis = allowed_analysis | {"source_coverage_gap_disclosed"}
    # The RAW analyzer status `source_coverage_gap` is deliberately never
    # allowed here. The producer replaces it with the class the module earned
    # for every accepted module, so seeing it in the block means at least one
    # coverage-gap module was NOT accepted — which must fail the shard.
    if any(
        not isinstance(status, str)
        or status.strip().lower() not in allowed_analysis
        for status in statuses
    ):
        problems.append(f"{label}:analysis_status=unhealthy")
    no_module = (
        required
        and discovered == 0
        and analyzed == 0
        and completed == 0
        and not_applicable == 1
        and skipped == 1
        and health == {"not_applicable_no_module_root": 1}
        and statuses == ["not_applicable_no_module_root"]
    )
    normal_complete = (
        analyzed > 0
        and discovered == analyzed
        and not_applicable == 0
        and completed == healthy_modules
        and skipped == benign_skips
        and completed + skipped + max(allowed_accepted, 0) == analyzed
        and health_total == analyzed
    )
    degraded_errors = _go_degraded_error_count(block["errors"], label, problems)
    if degraded_errors > 0 and allowed_accepted > 0:
        evidence_entries = sum(
            1
            for entry in block["errors"]
            if isinstance(entry, dict)
            and str(entry.get("level", "")).strip().lower() == "warning"
            and _GO_UPSTREAM_EVIDENCE_MARKER in str(entry.get("message", ""))
        )
        # Never discount more than the proven population, and never let a
        # discount turn a genuine surplus of degraded diagnostics into zero.
        degraded_errors -= min(evidence_entries, allowed_accepted, degraded_errors)
    if degraded_errors > 0 and coverage_receipts:
        # The coverage receipt gets its OWN budget — one per coherent entry —
        # because an accepted module can carry both its class's evidence
        # warning and its receipt; a single shared budget would leave the
        # second one counted and fail the shard on a proven degradation.
        coverage_evidence = sum(
            1
            for entry in block["errors"]
            if isinstance(entry, dict)
            and str(entry.get("level", "")).strip().lower() == "warning"
            and _GO_SOURCE_COVERAGE_EVIDENCE_MARKER in str(entry.get("message", ""))
        )
        degraded_errors -= min(
            coverage_evidence, len(coverage_receipts), degraded_errors
        )
    if (
        (required and not (no_module or normal_complete))
        or (not required and analyzed > 0 and not normal_complete)
        or any(value != 0 for value in counters.values())
        or modules_degraded != max(allowed_accepted, 0)
        # Must be exactly zero. The producer already discounts an accepted
        # module's REQUIRED evidence warning from this counter (cli.py), so a
        # non-zero value now means a genuine surplus of unproven degraded
        # coverage. The former `!= 0 and upstream_accepted <= 0` form left it
        # UNBOUNDED once a single upstream module was accepted: one proven
        # module licensed any number of unproven degradations.
        or degraded_diagnostics != 0
        or block["timed_out_at_phase"] not in (None, "")
        or bool(block["panic_recovered"])
        or degraded_errors != 0
        or ((completed > 0 or allowed_accepted > 0) and packages_loaded <= 0)
        or (completed == 0 and allowed_accepted <= 0 and packages_loaded != 0)
    ):
        problems.append(
            f"{label}:discovered={discovered},analyzed={analyzed},"
            f"completed={completed},skipped={skipped},health_total={health_total}"
        )


def _is_exact_dapr_caller_fanout_disposition(
    payload: dict[str, Any],
    block: dict[str, Any],
    label: str,
    go_problems: list[str],
) -> bool:
    """Recognize the one source-bound S11 caller-fanout known-red receipt.

    The analyzer remains honestly ``partial_recovered`` and all degradation
    fields remain visible. This validator-only disposition prevents the exact
    accepted Dapr source/caller population from failing an otherwise healthy
    shard; it is not a global acceptance of partial recovery.
    """
    expected_problems = [
        f"{label}:health_status=partial_recovered",
        f"{label}:analysis_status=unhealthy",
        (
            f"{label}:discovered=21,analyzed=21,completed=0,"
            "skipped=20,health_total=21"
        ),
    ]
    if label != "mg_dapr.dev.json:go" or go_problems != expected_problems:
        return False

    provenance = payload.get("provenance")
    source = provenance.get("source") if isinstance(provenance, dict) else None
    manifest = source.get("manifest") if isinstance(source, dict) else None
    source_commit = source.get("repository_commit") if isinstance(source, dict) else None
    if not (
        isinstance(provenance, dict)
        and isinstance(source, dict)
        and isinstance(manifest, dict)
        and provenance.get("schema_version") == "metricguard.report_provenance.v1"
        and isinstance(source_commit, str)
        and re.fullmatch(r"[0-9a-f]{40}", source_commit) is not None
        and source.get("repository_dirty") is False
        and manifest.get("status") == "verified"
        and manifest.get("entry") == "dapr"
        and manifest.get("repository_commit") == source_commit
        and manifest.get("repository_dirty") is False
    ):
        return False

    summary = payload.get("summary")
    total_findings = summary.get("total_findings") if isinstance(summary, dict) else None
    ssa_validated = (
        summary.get("ssa_validated_count") if isinstance(summary, dict) else None
    )
    raw_findings = block.get("raw_findings")
    filtered_findings = block.get("filtered_findings")
    if not (
        isinstance(summary, dict)
        and type(total_findings) is int
        and type(ssa_validated) is int
        and type(raw_findings) is int
        and type(filtered_findings) is int
        and total_findings >= ssa_validated > 0
        and raw_findings >= filtered_findings > 0
        and block.get("analyzer_raw_findings") == raw_findings
        and ssa_validated == filtered_findings
    ):
        return False

    expected_fields = {
        "modules_discovered": 21,
        "modules_analyzed": 21,
        "modules_completed": 0,
        "modules_not_applicable": 0,
        "modules_with_errors": 0,
        "modules_skipped": 20,
        "modules_degraded": 1,
        "type_check_failures": 0,
        "type_check_errors": 0,
        "partial_syntax_recovered": 0,
        "type_error_production_packages": 0,
        "type_error_nonproduction_packages": 0,
        "type_error_constraint_excluded_packages": 0,
        "trace_timeouts": 0,
        "caller_fanout_incomplete": 1,
        "wrapper_proof_panics": 0,
        "recovered_emitted_findings": 0,
        "analysis_status": ["ok", "degraded"],
        "health_status": {"test_example_skip": 20, "partial_recovered": 1},
        "degraded_coverage_diagnostics": 2,
        "timed_out_at_phase": None,
        "panic_recovered": None,
        "classification_proof_census_status": {"cannot_evaluate": 1},
    }
    if any(block.get(key) != value for key, value in expected_fields.items()):
        return False

    errors = block.get("errors")
    if not isinstance(errors, list):
        return False
    non_info = [
        entry
        for entry in errors
        if isinstance(entry, dict)
        and str(entry.get("level", "")).strip().lower() != "info"
    ]
    return [
        (entry.get("scope"), entry.get("level"), entry.get("message"))
        for entry in non_info
    ] == [
        ("global", "warning", _DAPR_CALLER_FANOUT_WARNING),
        ("module:dapr", "warning", _DAPR_CALLER_FANOUT_MODULE_WARNING),
    ]


def _is_exact_alloy_invalid_local_replacement_disposition(
    payload: dict[str, Any],
    block: dict[str, Any],
    label: str,
    go_problems: list[str],
) -> bool:
    """Recognize the dispositioned Round1054 S21 Alloy known-red receipt.

    ``Reports/audits/fp_campaign/RETURN_LANE_S7R_ALLOY.md:86-121`` binds the scanned
    Alloy source to the upstream invalid local replacement and dispositions this
    exact receipt as expected red until upstream fixes it, with no coverage
    credit. The analyzer remains honestly ``partial_recovered``; only this exact
    repository, source, health envelope, and replacement-revision cause may avoid
    failing the shard.
    """
    expected_problems = [
        f"{label}:health_status=partial_recovered",
        f"{label}:analysis_status=unhealthy",
        (
            f"{label}:discovered=6,analyzed=6,completed=0,"
            "skipped=5,health_total=6"
        ),
    ]
    if label != "mg_alloy.dev.json:go" or go_problems != expected_problems:
        return False

    provenance = payload.get("provenance")
    source = provenance.get("source") if isinstance(provenance, dict) else None
    manifest = source.get("manifest") if isinstance(source, dict) else None
    if not (
        isinstance(provenance, dict)
        and isinstance(source, dict)
        and isinstance(manifest, dict)
        and provenance.get("schema_version") == "metricguard.report_provenance.v1"
        and source.get("repository_commit")
        == _ALLOY_INVALID_LOCAL_REPLACEMENT_SOURCE_SHA
        and source.get("repository_dirty") is False
        and manifest.get("status") == "verified"
        and manifest.get("entry") == "alloy"
        and manifest.get("repository_commit")
        == _ALLOY_INVALID_LOCAL_REPLACEMENT_SOURCE_SHA
        and manifest.get("repository_dirty") is False
    ):
        return False

    expected_fields = {
        "modules_discovered": 6,
        "modules_analyzed": 6,
        "modules_completed": 0,
        "modules_not_applicable": 0,
        "modules_with_errors": 0,
        "modules_skipped": 5,
        "modules_degraded": 1,
        "packages_loaded": 406,
        "type_check_failures": 0,
        "type_check_errors": 0,
        "partial_syntax_recovered": 0,
        "type_error_production_packages": 0,
        "type_error_nonproduction_packages": 0,
        "type_error_constraint_excluded_packages": 0,
        "functions_indexed": 6764,
        "trace_timeouts": 0,
        "caller_fanout_incomplete": 0,
        "wrapper_proof_panics": 0,
        "raw_findings": 215,
        "analyzer_raw_findings": 215,
        "recovered_emitted_findings": 0,
        "filtered_findings": 211,
        "analysis_status": ["ok", "degraded"],
        "health_status": {
            "no_metric_imports": 3,
            "test_example_skip": 2,
            "partial_recovered": 1,
        },
        "degraded_coverage_diagnostics": 1,
        "timed_out_at_phase": None,
        "panic_recovered": None,
        "classification_proof_census_status": {"cannot_evaluate": 1},
    }
    if any(block.get(key) != value for key, value in expected_fields.items()):
        return False

    errors = block.get("errors")
    if not isinstance(errors, list):
        return False
    non_info = [
        entry
        for entry in errors
        if isinstance(entry, dict)
        and str(entry.get("level", "")).strip().lower() != "info"
    ]
    return (
        len(non_info) == 1
        and non_info[0].get("scope") == "module:alloy"
        and non_info[0].get("level") == "warning"
        and isinstance(non_info[0].get("message"), str)
        and _ALLOY_INVALID_LOCAL_REPLACEMENT_WARNING.fullmatch(
            non_info[0]["message"]
        )
        is not None
    )


def _validate_project_engine(
    block: dict[str, Any],
    label: str,
    required: bool,
    healthy_statuses: AbstractSet[str],
    problems: list[str],
    *,
    allow_project_errors: bool = False,
    allowed_incomplete: int = 0,
) -> tuple[int, int]:
    if not _require_keys(block, _REQUIRED_PROJECT_KEYS, label, problems):
        return -1, -1
    analyzed = _count(block, "projects_analyzed", label, problems)
    completed = _count(block, "projects_completed", label, problems)
    project_errors = _count(block, "projects_with_errors", label, problems)
    counters = {
        key: _count(block, key, label, problems)
        for key in ("project_timeouts", "project_crashes")
    }
    if not allow_project_errors:
        counters["projects_with_errors"] = project_errors
    status = block["health_status"]
    if not isinstance(status, str) or status.strip().lower() not in healthy_statuses:
        problems.append(f"{label}:health_status={status}")
    if (
        (required and analyzed <= 0)
        or completed + allowed_incomplete != analyzed
        or any(value != 0 for value in counters.values())
        or bool(block.get("degraded_classes"))
    ):
        problems.append(f"{label}:analyzed={analyzed},completed={completed}")
    return analyzed, completed


def count_java_build_manifests(source_root: Path) -> int:
    """Count real Java build manifests in the tree the scan actually covered."""
    found = 0
    for current, dirnames, filenames in os.walk(source_root):
        dirnames[:] = [
            name
            for name in dirnames
            if not name.startswith(".") and name not in _JAVA_CENSUS_PRUNED_DIRS
        ]
        found += sum(1 for name in filenames if name in _JAVA_BUILD_MANIFEST_NAMES)
        del current
    return found


def _is_exact_java_no_manifest_receipt(block: dict[str, Any], source_count: int) -> bool:
    """Exact receipt for "this tree carries no Java build manifest, at all".

    Deliberately exhaustive rather than permissive: every counter, status,
    error class and per-project warning must line up with "discovered N roots,
    analysed none, because none of them had a manifest". A single crash,
    timeout, missing warning receipt, extra error class or unexplained degraded
    project falls through to the full `_validate_java` and stays fatal — so
    this can never absorb a real Java SSA failure that merely happens to occur
    on a manifest-free corpus.
    """
    discovered = block.get("projects_discovered")
    if not isinstance(discovered, int) or isinstance(discovered, bool) or discovered < 1:
        return False
    if block.get("health_status") != "no_build_manifest":
        return False
    zero_keys = (
        "projects_analyzed",
        "projects_completed",
        "projects_attempted",
        "projects_envelopes_received",
        "project_timeouts",
        "project_crashes",
        "jdt_batch_crashes",
        "jdt_recovered_with_bindings",
        "jdt_no_binding_fallback_files",
        "jdt_skipped_files",
        "source_walk_failures",
        "source_header_read_failures",
        "source_files_omitted",
    )
    if any(block.get(key) != 0 for key in zero_keys):
        return False
    if block.get("projects_with_errors") != discovered:
        return False
    if block.get("projects_degraded") != discovered:
        return False
    if block.get("status_breakdown") != {"no_build_manifest": discovered}:
        return False
    if block.get("error_classes") != {"no_build_manifest": discovered}:
        return False
    if block.get("degraded_classes") != []:
        return False
    if block.get("source_set_complete") is not True:
        return False
    if block.get("source_files") != source_count:
        return False
    roles = block.get("project_roles")
    if not isinstance(roles, dict) or set(roles) - _PROJECT_ROLES:
        return False
    if any(
        not isinstance(value, int) or isinstance(value, bool) or value < 0
        for value in roles.values()
    ):
        return False
    if sum(roles.values()) != discovered:
        return False
    errors = block.get("errors")
    if not isinstance(errors, list) or len(errors) != discovered:
        return False
    return all(
        isinstance(entry, dict)
        and str(entry.get("level", "")).strip().lower() == "warning"
        and entry.get("error_class") == "no_build_manifest"
        and entry.get("not_applicable_no_project_root") is False
        for entry in errors
    )


def _java_partial_classpath_receipt_bounds(
    block: dict[str, Any],
    accepted_statuses: set[str],
    coherent_proofs: list[dict[str, Any]],
) -> tuple[int, int, bool]:
    """Bound partial-classpath counters by projects and matched events.

    ``error_classes`` counts diagnostic events, while
    ``allowed_degraded_projects`` is deliberately unique per project. Multiple
    same-project diagnostics may therefore map to one coherent project receipt;
    an event at any other scope remains unmatched and fatal.
    """
    errors = block.get("errors")
    if not isinstance(errors, list):
        return 0, 0, False
    accepted_projects = {
        proof["project"]
        for proof in coherent_proofs
        if proof.get("class") in accepted_statuses
    }
    events = [
        entry
        for entry in errors
        if isinstance(entry, dict)
        and entry.get("error_class") == "partial_classpath"
    ]
    matched_scopes = [
        entry["scope"]
        for entry in events
        if str(entry.get("level", "")).strip().lower() == "warning"
        and entry.get("scope") in accepted_projects
    ]
    minimum = len(accepted_projects)
    maximum = minimum + len(matched_scopes) - len(set(matched_scopes))
    return minimum, maximum, len(matched_scopes) == len(events)


def _java_timeout_event_candidate(entry: object) -> bool:
    return bool(
        isinstance(entry, dict)
        and (
            entry.get("error_class") == "dependency_timeout"
            or entry.get("timed_out") is True
            or re.search(
                r"\b(?:timed out|time[- ]?out|timeout)\b",
                str(entry.get("message", "")), re.I,
            )
        )
    )


def _java_attributed_timeout_receipts_match(
    block: dict[str, Any],
    accepted_statuses: set[str],
    coherent_proofs: list[dict[str, Any]],
    timeout_count: int,
) -> bool:
    """Accept only timeout events bound to exact attributed resolver failures.

    A project proof quantifies the incomplete bindings; the native timeout
    diagnostic must additionally prove that its resolver process tree ended.
    A generic timeout or extra event cannot borrow a project's attribution.
    """
    attributed_statuses = {
        "partial_classpath_attributed", "partial_recovered_attributed"
    }
    proofs = [
        proof for proof in coherent_proofs
        if proof.get("class") in accepted_statuses & attributed_statuses
    ]
    expected_pairs = {
        (proof["project"], outcome["resolver"])
        for proof in proofs
        for outcome in proof["resolver_outcomes"]
        if "dependency_timeout" in outcome["failure_kinds"]
    }
    errors = block.get("errors")
    if not expected_pairs or not isinstance(errors, list):
        return False
    events = [entry for entry in errors if _java_timeout_event_candidate(entry)]
    if len(events) != len(expected_pairs):
        return False
    if any(
        entry.get("error_class") != "dependency_timeout"
        or str(entry.get("level", "")).strip().lower() != "warning"
        or entry.get("timed_out") is not True
        or entry.get("process_tree_terminated") is not True
        or (entry.get("scope"), entry.get("dependency_resolver")) not in expected_pairs
        for entry in events
    ):
        return False
    if {
        (entry["scope"], entry["dependency_resolver"]) for entry in events
    } != expected_pairs:
        return False
    if timeout_count != len({project for project, _resolver in expected_pairs}):
        return False
    # The per-project proof has already passed exact binding arithmetic in
    # _coherent_java_allowed_counts. Also bind it to the aggregate transport
    # counters, which must account for at least the proved project population.
    for aggregate_key, proof_key in (
        ("source_files", "source_files"),
        ("binding_files_total", "binding_files_total"),
        ("binding_files_resolved", "binding_files_resolved"),
        ("binding_files_full", "binding_files_full"),
        ("binding_files_source_only", "binding_files_source_only"),
        ("binding_files_no_binding", "binding_files_no_binding"),
        ("binding_files_skipped", "binding_files_skipped"),
        ("sink_sites", "sink_sites"),
        ("sink_sites_bound", "sink_sites_bound"),
    ):
        aggregate_value = block.get(aggregate_key)
        proved_value = sum(int(proof[proof_key]) for proof in proofs)
        if type(aggregate_value) is not int or aggregate_value < proved_value:
            return False
        if block.get("projects_analyzed") == len(proofs) and aggregate_value != proved_value:
            return False
    return True


def _validate_java(
    block: dict[str, Any], label: str, required: bool, problems: list[str]
) -> None:
    if not _require_keys(block, _REQUIRED_JAVA_KEYS, label, problems):
        return
    # Allowed-class proofs must be established BEFORE the generic project
    # validation: a repo whose only degradations are coherent proof-bound
    # allowed classes may carry that class as its repo-level health_status.
    (
        allowed_counts,
        ruled_toolchain_proofs,
        attributed_proofs,
        coherent_proofs,
    ) = _coherent_java_allowed_counts(block, label, problems)
    pre_statuses = (
        block["status_breakdown"]
        if isinstance(block.get("status_breakdown"), dict)
        else {}
    )
    accepted_statuses = {
        status
        for status, coherent in allowed_counts.items()
        if coherent > 0 and pre_statuses.get(status) == coherent
    }
    allowed_accepted_total = sum(
        allowed_counts[status] for status in accepted_statuses
    )
    pre_error_classes = block.get("error_classes")
    pre_partial_classpath_count = (
        pre_error_classes.get("partial_classpath", 0)
        if isinstance(pre_error_classes, dict)
        else -1
    )
    classpath_minimum, classpath_maximum, classpath_events_matched = (
        _java_partial_classpath_receipt_bounds(
            block, accepted_statuses, coherent_proofs
        )
    )
    classpath_events_fully_receipted = (
        type(pre_partial_classpath_count) is int
        and pre_partial_classpath_count > 0
        and classpath_events_matched
        and classpath_minimum <= pre_partial_classpath_count <= classpath_maximum
    )
    accepted_repo_health = (
        {"partial_classpath"} if classpath_events_fully_receipted else set()
    )
    analyzed, _ = _validate_project_engine(
        block,
        label,
        False,
        _HEALTHY_JAVA_STATUSES | accepted_statuses | accepted_repo_health,
        problems,
        # projects_with_errors keeps counting allowed-class projects (raw
        # visibility); its exactness is enforced below by
        # degraded_accounting_mismatch (== degraded statuses) and
        # java_degraded_counters (== coherent proof entries).
        allow_project_errors=bool(accepted_statuses),
    )
    project_errors = _count(block, "projects_with_errors", label, problems)
    projects_degraded = _count(block, "projects_degraded", label, problems)
    counters = {
        key: _count(block, key, label, problems)
        for key in ("jdt_no_binding_fallback_files", "jdt_skipped_files")
    }
    batch_crashes = _count(block, "jdt_batch_crashes", label, problems)
    recovered_bindings = _count(block, "jdt_recovered_with_bindings", label, problems)
    discovered = _count(block, "projects_discovered", label, problems)
    source_files = _count(block, "source_files", label, problems)
    source_set_complete = block["source_set_complete"]
    if type(source_set_complete) is not bool:
        problems.append(f"{label}:source_set_complete=invalid")
    source_loss_counts = {
        key: _count(block, key, label, problems)
        for key in (
            "source_walk_failures",
            "source_header_read_failures",
            "source_files_omitted",
        )
    }
    source_loss_counts_valid = all(value >= 0 for value in source_loss_counts.values())
    source_loss_total = (
        sum(source_loss_counts.values()) if source_loss_counts_valid else -1
    )
    source_set_incomplete = bool(
        type(source_set_complete) is bool
        and (source_set_complete is not True or source_loss_total > 0)
    )
    if source_set_incomplete:
        problems.append(
            f"{label}:java_source_set_incomplete="
            f"complete:{str(source_set_complete).lower()},"
            f"walk:{source_loss_counts['source_walk_failures']},"
            f"header:{source_loss_counts['source_header_read_failures']},"
            f"omitted:{source_loss_counts['source_files_omitted']}"
        )
    if source_set_complete is True and source_loss_total > 0:
        problems.append(f"{label}:source_completeness_mismatch")
    for key in ("projects_attempted", "projects_envelopes_received"):
        if _count(block, key, label, problems) != analyzed:
            problems.append(f"{label}:{key}_mismatch")
    statuses = _counter_map(block["status_breakdown"], "status_breakdown", label, problems)
    not_applicable = discovered - analyzed
    degraded_status_count = -1
    if statuses is not None:
        status_total = sum(statuses.values())
        na_count = statuses.get("not_applicable_no_project_root", 0)
        if status_total != discovered or na_count != not_applicable:
            problems.append(f"{label}:status_breakdown_mismatch")
        degraded_status_count = sum(
            count
            for status, count in statuses.items()
            if status not in _HEALTHY_JAVA_STATUSES
        )
        unknown_statuses = set(statuses) - (
            _HEALTHY_JAVA_STATUSES
            | _ALLOWED_JAVA_DEGRADED_STATUSES
            | {
                "analysis_timeout",
                "degraded_build",
                "dependency_timeout",
                "jdt_crash_partial",
                "jdt_npe_partial",
                "no_build_manifest",
                "partial_classpath",
                "partial_recovered",
                "partial_source_set",
                "scanner_crash",
            }
        )
        if unknown_statuses:
            problems.append(
                f"{label}:status_breakdown_unknown={','.join(sorted(unknown_statuses))}"
            )
        # Claim/proof symmetry per allowed class: a status claim without the
        # exact coherent-proof count — or proof entries without the matching
        # status claim — is unhealthy in either direction.
        for status in sorted(_ALLOWED_JAVA_DEGRADED_STATUSES):
            claimed = statuses.get(status, 0)
            if claimed != allowed_counts[status]:
                problems.append(
                    f"{label}:{status}_proof_mismatch="
                    f"claims:{claimed},proofs:{allowed_counts[status]}"
                )
        unproven_degraded = degraded_status_count - allowed_accepted_total
        if unproven_degraded:
            problems.append(f"{label}:status_breakdown_degraded")
        if (
            degraded_status_count != project_errors
            or degraded_status_count != projects_degraded
        ):
            problems.append(f"{label}:degraded_accounting_mismatch")
    roles = _counter_map(block["project_roles"], "project_roles", label, problems)
    if roles is not None and sum(roles.values()) != discovered:
        problems.append(f"{label}:project_roles_mismatch")
    if roles is not None and set(roles) - _PROJECT_ROLES:
        problems.append(f"{label}:project_roles_unknown")
    _require_empty_string_list(
        block["degraded_classes"], "degraded_classes", label, problems
    )
    error_classes = _counter_map(
        block["error_classes"], "error_classes", label, problems
    )
    partial_source_status_count = (
        statuses.get("partial_source_set", 0) if statuses is not None else -1
    )
    partial_source_error_count = (
        error_classes.get("partial_source_set", 0)
        if error_classes is not None
        else -1
    )
    if statuses is not None and error_classes is not None:
        # The aggregate source quartet proves only whether any source loss
        # occurred, not the number of affected projects. Require existential
        # agreement with the error-class receipt and safe project-count bounds.
        # A source-incomplete project's status may be masked by a worse
        # simultaneous failure (for example a scanner crash), so explicit
        # partial-source status claims are a lower bound only.
        if (
            source_set_incomplete != (partial_source_error_count > 0)
            or partial_source_status_count > partial_source_error_count
            or partial_source_error_count > projects_degraded
            or partial_source_error_count > discovered
        ):
            problems.append(
                f"{label}:partial_source_set_receipt_mismatch="
                f"incomplete:{str(source_set_incomplete).lower()},"
                f"statuses:{partial_source_status_count},"
                f"errors:{partial_source_error_count}"
            )
    fully_recovered_jdt = (
        batch_crashes > 0
        and recovered_bindings > 0
        and counters["jdt_no_binding_fallback_files"] == 0
        and counters["jdt_skipped_files"] == 0
    )
    allowed_error_classes = {"orphan_emission"}
    if not_applicable > 0:
        allowed_error_classes.add("no_build_manifest")
    if fully_recovered_jdt:
        allowed_error_classes.update(_RECOVERABLE_JAVA_ERROR_CLASSES)
    if error_classes is not None:
        no_metric_import_count = error_classes.get("no_metric_import", 0)
        java_errors = block["errors"]
        no_metric_import_receipts = (
            sum(
                1
                for entry in java_errors
                if isinstance(entry, dict)
                and str(entry.get("level", "")).strip().lower() == "info"
                and entry.get("error_class") == "no_metric_import"
            )
            if isinstance(java_errors, list)
            else -1
        )
        if no_metric_import_count:
            exact_loose_root_receipts = (
                set(error_classes) == {"no_metric_import"}
                and no_metric_import_receipts == no_metric_import_count
                and no_metric_import_count == not_applicable
            )
            if exact_loose_root_receipts:
                allowed_error_classes.add("no_metric_import")
            else:
                problems.append(f"{label}:no_metric_import_receipt_mismatch")
        # Raw error-class counters for allowed-class projects stay VISIBLE
        # (never zeroed). The validator accepts them only inside the bounded
        # population of coherent projects plus duplicate, same-project events.
        partial_classpath_count = error_classes.get("partial_classpath", 0)
        if partial_classpath_count:
            if classpath_events_fully_receipted:
                allowed_error_classes.add("partial_classpath")
            else:
                problems.append(
                    f"{label}:partial_classpath_receipt_mismatch="
                    f"count:{partial_classpath_count},"
                    f"allowed:{classpath_maximum}"
                )
        timeout_count = error_classes.get("dependency_timeout", 0)
        timeout_claimed = any(
            proof.get("class") in accepted_statuses
            and proof.get("class") in {
                "partial_classpath_attributed", "partial_recovered_attributed"
            }
            and any(
                "dependency_timeout" in outcome["failure_kinds"]
                for outcome in proof["resolver_outcomes"]
            )
            for proof in coherent_proofs
        )
        timeout_observed = isinstance(block["errors"], list) and any(
            _java_timeout_event_candidate(entry) for entry in block["errors"]
        )
        if timeout_claimed or timeout_count or timeout_observed:
            if _java_attributed_timeout_receipts_match(
                block, accepted_statuses, coherent_proofs, timeout_count
            ):
                allowed_error_classes.add("dependency_timeout")
            else:
                problems.append(f"{label}:dependency_timeout_receipt_mismatch")
        invalid_classes = {
            error_class
            for error_class in error_classes
            if error_class not in allowed_error_classes
        }
        if invalid_classes:
            problems.append(
                f"{label}:error_classes_unhealthy={','.join(sorted(invalid_classes))}"
            )
    allowed_toolchain_warning_indexes: set[int] = set()
    allowed_attributed_warning_indexes: set[int] = set()
    ruled_toolchain_warnings: list[tuple[str, str, str, str]] = []
    attributed_warnings: list[dict[str, Any]] = []
    java_errors = block["errors"]
    if isinstance(java_errors, list):
        for index, entry in enumerate(java_errors):
            if not isinstance(entry, dict):
                continue
            allowed_class = entry.get("allowed_degradation_class")
            if allowed_class in {
                "partial_classpath_attributed",
                "partial_recovered_attributed",
            }:
                receipt = {
                    key: value
                    for key, value in entry.items()
                    if key
                    not in {
                        "scope",
                        "level",
                        "message",
                        "allowed_degradation_class",
                    }
                }
                receipt["class"] = allowed_class
                expected_message = (
                    "Java SSA degradation completely attributed: "
                    f"class={allowed_class}; project={entry.get('project')}"
                )
                if (
                    str(entry.get("level", "")).strip().lower() != "warning"
                    or entry.get("scope") != entry.get("project")
                    or entry.get("message") != expected_message
                ):
                    problems.append(f"{label}:errors[{index}]=invalid_attributed_warning")
                else:
                    attributed_warnings.append(receipt)
                    allowed_attributed_warning_indexes.add(index)
                continue
            if entry.get("toolchain_gap") is not True:
                continue
            build_system = entry.get("build_system")
            if build_system not in _RULED_JAVA_TOOLCHAIN_BUILD_SYSTEMS:
                continue
            scope = entry.get("scope")
            requirement_evidence = entry.get("requirement_evidence")
            host_jdk = entry.get("host_jdk")
            if (
                str(entry.get("level", "")).strip().lower() == "warning"
                and isinstance(scope, str)
                and scope.strip()
                and isinstance(requirement_evidence, str)
                and requirement_evidence.strip()
                and isinstance(host_jdk, str)
                and host_jdk.strip()
            ):
                ruled_toolchain_warnings.append(
                    (scope, build_system, requirement_evidence, host_jdk)
                )
                allowed_toolchain_warning_indexes.add(index)
            else:
                problems.append(f"{label}:errors[{index}]=invalid_toolchain_warning")
    if sorted(ruled_toolchain_warnings) != sorted(ruled_toolchain_proofs):
        problems.append(
            f"{label}:build_toolchain_unavailable_warning_mismatch="
            f"claims:{len(ruled_toolchain_proofs)},"
            f"warnings:{len(ruled_toolchain_warnings)}"
        )
    canonical_attributed_proofs = sorted(
        json.dumps(row, sort_keys=True, separators=(",", ":"))
        for row in attributed_proofs
    )
    canonical_attributed_warnings = sorted(
        json.dumps(row, sort_keys=True, separators=(",", ":"))
        for row in attributed_warnings
    )
    if canonical_attributed_warnings != canonical_attributed_proofs:
        problems.append(
            f"{label}:attributed_degradation_warning_mismatch="
            f"proofs:{len(attributed_proofs)},warnings:{len(attributed_warnings)}"
        )
    degrading_errors = _coverage_degrading_error_count(
        block["errors"],
        "errors",
        label,
        problems,
        warning_markers=(
            "degraded",
            "source set incomplete",
            "source set completeness missing",
            "source discovery incomplete",
            "source files omitted",
        ),
        allowed_warning_indexes=(
            allowed_toolchain_warning_indexes | allowed_attributed_warning_indexes
        ),
    )
    if degrading_errors != 0:
        problems.append(f"{label}:coverage_degrading_errors={degrading_errors}")
    if required and discovered <= 0:
        problems.append(f"{label}:projects_discovered={discovered}")
    if analyzed > 0 and source_files <= 0:
        problems.append(f"{label}:source_files={source_files}")
    expected_no_binding = sum(
        int(entry["jdt_no_binding_fallback_files"]) for entry in attributed_proofs
    )
    expected_skipped = sum(
        int(entry["jdt_skipped_files"]) for entry in attributed_proofs
    )
    if (
        projects_degraded != allowed_accepted_total
        or counters["jdt_no_binding_fallback_files"] != expected_no_binding
        or counters["jdt_skipped_files"] != expected_skipped
    ):
        problems.append(f"{label}:java_degraded_counters")
    if batch_crashes > 0 and recovered_bindings <= 0:
        problems.append(f"{label}:jdt_crash_unrecovered")


def _validate_csharp(
    block: dict[str, Any], label: str, required: bool, problems: list[str]
) -> None:
    if not _require_keys(block, _REQUIRED_CSHARP_KEYS, label, problems):
        return
    statuses = _counter_map(block["status_breakdown"], "status_breakdown", label, problems)
    projectless_receipts = _csharp_projectless_receipt_count(block, label, problems)
    allowed_recovery_proofs = _csharp_allowed_recovery_proofs(block, label, problems)
    allowed_recovery_count = len(allowed_recovery_proofs)
    attributed_build_proofs = _csharp_degraded_build_proofs(block, label, problems)
    attributed_build_count = len(attributed_build_proofs)
    # Computed early (before the status-breakdown / mixed-status checks
    # below) so both use the SAME parsed counter. No budget is computed
    # here — per the FINAL design ruling (see the module comment above
    # _validate_go), single-accounting at emission (cs_scanner.py) means
    # error_classes already contains ONLY unattributed events, so every
    # check below is an exact comparison with no forgiveness of any kind.
    error_classes = _counter_map(block["error_classes"], "error_classes", label, problems)
    projectless_claims = (
        statuses.get("not_applicable_no_project_root", 0)
        if statuses is not None
        else 0
    )
    recovery_claims = (
        statuses.get("complete_present_source_adhoc", 0)
        if statuses is not None
        else 0
    )
    attributed_build_claims = (
        statuses.get("degraded_build_attributed", 0)
        if statuses is not None
        else 0
    )
    if projectless_claims != projectless_receipts:
        problems.append(
            f"{label}:not_applicable_no_project_root_proof_mismatch="
            f"claims:{projectless_claims},proofs:{projectless_receipts}"
        )
    if recovery_claims != allowed_recovery_count:
        problems.append(
            f"{label}:complete_present_source_adhoc_proof_mismatch="
            f"claims:{recovery_claims},proofs:{allowed_recovery_count}"
        )
    if attributed_build_claims != attributed_build_count:
        problems.append(
            f"{label}:degraded_build_attributed_proof_mismatch="
            f"claims:{attributed_build_claims},proofs:{attributed_build_count}"
        )
    accepted_recoveries = (
        allowed_recovery_count
        if recovery_claims == allowed_recovery_count
        else 0
    )
    accepted_attributed_builds = (
        attributed_build_count
        if attributed_build_claims == attributed_build_count
        else 0
    )
    analyzed, _ = _validate_project_engine(
        block,
        label,
        required,
        _HEALTHY_CSHARP_STATUSES | _ALLOWED_CSHARP_DEGRADED_STATUSES,
        problems,
        allow_project_errors=True,
        allowed_incomplete=accepted_recoveries,
    )
    project_errors = _count(block, "projects_with_errors", label, problems)
    source_files = _count(block, "source_files", label, problems)
    if required and source_files <= 0:
        problems.append(f"{label}:source_files={source_files}")
    warning_projects = -1
    if statuses is not None:
        if sum(statuses.values()) != analyzed:
            problems.append(f"{label}:status_breakdown_mismatch")
        invalid_statuses = {
            status
            for status in statuses
            if status not in (
                _HEALTHY_CSHARP_STATUSES | _ALLOWED_CSHARP_DEGRADED_STATUSES
            )
        }
        if invalid_statuses:
            problems.append(
                f"{label}:status_breakdown_unhealthy={','.join(sorted(invalid_statuses))}"
            )
        scalar_status = block["health_status"]
        if (
            not isinstance(scalar_status, str)
            or statuses.get(scalar_status.strip().lower(), 0) <= 0
        ):
            problems.append(f"{label}:health_status_breakdown_mismatch")
        warning_projects = sum(
            statuses.get(status, 0)
            for status in (
                "template_coverage_warning",
                "nonproduction_coverage_warning",
            )
        )
        if (
            attributed_build_claims or attributed_build_count
        ) and accepted_attributed_builds != project_errors:
            problems.append(
                f"{label}:degraded_build_attributed_error_mismatch="
                f"claims:{accepted_attributed_builds},errors:{project_errors}"
            )
        if accepted_attributed_builds:
            # AD-review round 2 (post 3a759fec2's blanket-removal being
            # BLOCKED by Attack A): ``warning_projects`` (units whose final
            # status is template_coverage_warning/nonproduction_coverage_
            # warning) is a legitimate trigger alongside an attributed
            # build ONLY when the claimed count is verifiably backed by
            # real error_classes evidence — status_breakdown's warning
            # counts have no proof-tuple of their own anywhere (unlike
            # degraded_build_attributed/complete_present_source_adhoc,
            # independently verified via allowed_degraded_projects), so a
            # report could otherwise claim more warning-status units than
            # any real diagnostic backs.
            #
            # FINAL DESIGN RULING (post round 4/Attack E — see the module
            # comment above _validate_go): NO forgiveness/budget of any
            # kind is computed here. This works exactly BECAUSE
            # cs_scanner.py's single-accounting at emission already
            # excludes an attributed unit's own diagnostic from
            # error_classes entirely (the event lives in the receipt only)
            # — so, for a FRESH (post-this-ruling) scan, every count in
            # error_classes is ALREADY exclusively genuine warning-status
            # evidence, and the raw per-class MAX is a correct, TIGHT lower
            # bound on warning_projects with no subtraction needed (a class
            # with count K implies at least K distinct units carry it,
            # since a unit contributes at most 1 to any class's count).
            #
            # Frozen reports (every canary-4/round1036/round1036-attempt3
            # artifact — single-accounting postdates all of them) still
            # carry the OLD double-counted error_classes, so this bound is
            # only approximate for them (it cannot know an attributed
            # unit's own unrecorded contribution is present) — the SAME
            # pre-existing limitation warning_error_class_mismatch's
            # boolean-only comparison already carries for legacy data,
            # not a new gap this ruling introduces.
            warning_backing_classes = _ALLOWED_CSHARP_ERROR_CLASSES - {
                "build_policy_diagnostic"
            }
            verified_warning_capacity = max(
                (
                    count
                    for cls, count in (error_classes or {}).items()
                    if cls in warning_backing_classes
                ),
                default=0,
            )
            if accepted_recoveries or (
                warning_projects and warning_projects > verified_warning_capacity
            ):
                problems.append(f"{label}:attributed_build_mixed_project_statuses")
        elif accepted_recoveries:
            # Two-sided, each side bound to a PROVEN producer invariant —
            # not a budget, tolerance, or per-class forgiveness.
            #
            # LOWER bound (new): every accepted adhoc recovery has
            # ``analysis_completed is False`` (its receipt gate REQUIRES it),
            # and EVERY cs_scanner.py site that sets analysis_completed=False
            # also sets ``summary.error`` (the explicit assignments plus the
            # ``if not summary.analysis_completed and not summary.error``
            # backstop). ``project_errors`` (cli.py: ``len([s for s in
            # summaries if s.error])``) therefore counts each recovered unit
            # exactly once, so it can never fall BELOW accepted_recoveries.
            #
            # UPPER bound: warning-status units MAY carry a summary-level
            # error but are not required to. _parse_cs_stderr demotes a
            # nonproduction-class WARNING line to level "info", and only a
            # non-info line sets summary.error — so a
            # template_coverage_warning / nonproduction_coverage_warning unit
            # built purely from WARNING lines contributes 0 here, while one
            # whose diagnostic arrived as an ERROR line contributes 1. The
            # previous exact equality asserted that EVERY warning unit
            # contributes, which the corpus refutes: azure-webjobs-sdk,
            # durabletask, prometheus-net, ApplicationInsights-dotnet,
            # orleans, semantic-kernel and marten all validate healthy today
            # with warning_projects > 0 and projects_with_errors == 0 (they
            # reach the sibling ``elif`` below, which is why the
            # contradiction stayed invisible until an adhoc recovery and a
            # warning unit co-occurred — round1036-attempt4 S19 ``aspire``:
            # 3 recoveries + 1 template_coverage_warning, errors=3).
            # This validator's own 3a759fec2 comment above already records
            # the same finding ("project_errors also never counts
            # warning-status units at all"), and the attributed-build check
            # above depends on it (``accepted_attributed_builds !=
            # project_errors``, no warning term).
            #
            # Any unit with an error beyond these two proven accounts still
            # fails, exactly as before.
            if not (
                accepted_recoveries
                <= project_errors
                <= warning_projects + accepted_recoveries
            ):
                problems.append(f"{label}:project_errors_unaccounted")
        elif project_errors > warning_projects:
            problems.append(f"{label}:project_errors_unaccounted")
    roles = _counter_map(block["project_roles"], "project_roles", label, problems)
    if roles is not None and sum(roles.values()) != analyzed:
        problems.append(f"{label}:project_roles_mismatch")
    if roles is not None and set(roles) - _PROJECT_ROLES:
        problems.append(f"{label}:project_roles_unknown")
    # error_classes was already computed above (before the status-breakdown
    # block) so the mixed-status check could share it; re-used here rather
    # than re-parsed.
    allowed_template_warning_indexes: set[int] = set()
    if error_classes is not None:
        allowed_recovery_error_count = error_classes.get("degraded_build", 0)
        # FINAL DESIGN RULING (post round 4/Attack E — see the module
        # comment above _validate_go): NO per-class forgiveness of any
        # kind. ``missing_project_reference``/``unsupported_framework``
        # (formerly exempted via ``_CSHARP_ATTRIBUTED_ERROR_CLASSES`` when
        # "explained" by an attributed unit's own failure) are simply
        # invalid whenever present — under single-accounting, an attributed
        # unit's own diagnostic is EXCLUDED from error_classes at emission
        # (cs_scanner.py), so these classes can now ONLY appear here from a
        # genuinely unattributed, unresolved unit, which is exactly what
        # this check exists to catch. ``degraded_build``'s separate,
        # PRE-EXISTING (not introduced by any round of this fix chain)
        # count-bound exemption is untouched — flagged as a parallel,
        # not-yet-attacked residual, not folded into this ruling.
        invalid_classes = {
            error_class
            for error_class in error_classes
            if error_class not in _ALLOWED_CSHARP_ERROR_CLASSES
            and not (
                error_class == "degraded_build"
                and allowed_recovery_error_count
                <= accepted_recoveries + accepted_attributed_builds
                and accepted_recoveries + accepted_attributed_builds > 0
            )
        }
        if invalid_classes:
            problems.append(
                f"{label}:error_classes_unhealthy={','.join(sorted(invalid_classes))}"
            )
        # FINAL DESIGN RULING: no forgiveness here either — the exact,
        # unmodified count. Single-accounting at emission (cs_scanner.py)
        # already excludes every attributed unit's own diagnostic from
        # error_classes, so nothing here double-counts and there is
        # nothing left to subtract. ``degraded_build``'s separate,
        # pre-existing unconditional exclusion (same residual noted above)
        # is left as-is.
        nonproduction_error_count = 0
        for error_class, count in error_classes.items():
            if error_class == "build_policy_diagnostic":
                continue
            if error_class == "degraded_build" and (
                accepted_recoveries + accepted_attributed_builds > 0
            ):
                continue
            nonproduction_error_count += count
        if bool(nonproduction_error_count) != bool(warning_projects):
            problems.append(f"{label}:warning_error_class_mismatch")
        template_warning_budget = min(
            statuses.get("template_coverage_warning", 0) if statuses else 0,
            error_classes.get("template_placeholder", 0),
        )
        csharp_errors = block["errors"]
        for index, entry in enumerate(
            csharp_errors if isinstance(csharp_errors, list) else []
        ):
            if template_warning_budget <= 0 or not isinstance(entry, dict):
                continue
            scope = str(entry.get("scope", "")).replace("\\", "/").lower()
            message = str(entry.get("message", "")).lower()
            level = str(entry.get("level", "")).strip().lower()
            if (
                level == "warning"
                and "c# ssa degraded (adhocworkspace fallback)" in message
                and any("template" in part for part in scope.split("/") if part)
            ):
                allowed_template_warning_indexes.add(index)
                template_warning_budget -= 1
    _require_empty_string_list(
        block["degraded_classes"], "degraded_classes", label, problems
    )
    allowed_recovery_warning_indexes: set[int] = set()
    allowed_attributed_build_warning_indexes: set[int] = set()
    structured_recovery_warnings: list[tuple[Any, ...]] = []
    structured_attributed_build_warnings: list[tuple[Any, ...]] = []
    csharp_errors = block["errors"]
    if isinstance(csharp_errors, list):
        expected_attributions = [proof[-1] for proof in allowed_recovery_proofs]
        proof_messages = set(expected_attributions)
        observed_attributions: list[Any] = []
        for index, entry in enumerate(csharp_errors):
            if not isinstance(entry, dict):
                continue
            recovery_message = entry.get("message")
            if (
                str(entry.get("level", "")).strip().lower() == "warning"
                and isinstance(recovery_message, str)
                and recovery_message in proof_messages
            ):
                allowed_recovery_warning_indexes.add(index)
                if entry.get("allowed_degradation_class") is None:
                    observed_attributions.append(recovery_message)
            if entry.get("allowed_degradation_class") != "complete_present_source_adhoc":
                if entry.get("allowed_degradation_class") != "degraded_build_attributed":
                    continue
                structured = _csharp_degraded_build_receipt_tuple(
                    entry, class_field="allowed_degradation_class"
                )
                expected_message = (
                    "C# SSA degraded build attributed: "
                    f"failures={entry.get('workspace_failures_total')}; "
                    f"project={entry.get('project')}"
                )
                if (
                    str(entry.get("level", "")).strip().lower() != "warning"
                    or entry.get("scope") != entry.get("project")
                    or entry.get("message") != expected_message
                ):
                    problems.append(
                        f"{label}:errors[{index}]=invalid_attributed_build_warning"
                    )
                    continue
                structured_attributed_build_warnings.append(structured)
                allowed_attributed_build_warning_indexes.add(index)
                continue
            structured = _csharp_recovery_receipt_tuple(
                entry, class_field="allowed_degradation_class"
            )
            expected_structured_message = (
                "C# SSA complete present-source recovery: "
                f"reason={entry.get('degradation_reason')}; "
                f"source_files={entry.get('source_files')}"
            )
            if (
                str(entry.get("level", "")).strip().lower() != "warning"
                or entry.get("scope") != entry.get("project")
                or entry.get("message") != expected_structured_message
            ):
                problems.append(f"{label}:errors[{index}]=invalid_recovery_warning")
                continue
            structured_recovery_warnings.append(structured)
            allowed_recovery_warning_indexes.add(index)
        if sorted(observed_attributions, key=repr) != sorted(
            expected_attributions, key=repr
        ):
            problems.append(
                f"{label}:complete_present_source_adhoc_attribution_mismatch="
                f"proofs:{len(expected_attributions)},"
                f"warnings:{len(observed_attributions)}"
            )
    if sorted(structured_recovery_warnings, key=repr) != sorted(
        allowed_recovery_proofs, key=repr
    ):
        problems.append(
            f"{label}:complete_present_source_adhoc_warning_mismatch="
            f"claims:{len(allowed_recovery_proofs)},"
            f"warnings:{len(structured_recovery_warnings)}"
        )
    if sorted(structured_attributed_build_warnings, key=repr) != sorted(
        attributed_build_proofs, key=repr
    ):
        problems.append(
            f"{label}:degraded_build_attributed_warning_mismatch="
            f"claims:{len(attributed_build_proofs)},"
            f"warnings:{len(structured_attributed_build_warnings)}"
        )
    degrading_errors = _coverage_degrading_error_count(
        block["errors"],
        "errors",
        label,
        problems,
        allowed_warning_indexes=(
            allowed_template_warning_indexes | allowed_recovery_warning_indexes
            | allowed_attributed_build_warning_indexes
        ),
    )
    if degrading_errors != 0:
        problems.append(f"{label}:coverage_degrading_errors={degrading_errors}")


def _is_exact_ts_intentional_skip_receipt(
    block: dict[str, Any], source_count: int
) -> bool:
    if source_count <= 0:
        return False
    reasons = block.get("skip_reason_counts")
    if (
        not isinstance(reasons, dict)
        or set(reasons) != _TS_INTENTIONAL_SKIP_REASONS
        or any(type(value) is not int or value < 0 for value in reasons.values())
        or sum(reasons.values()) != source_count
    ):
        return False
    integer_fields = (
        "source_files_discovered",
        "files_dispatched",
        "files_intentionally_skipped",
        "parent_projects_prescanned",
        "worker_summary_receipts_expected",
        "worker_summary_receipts_received",
        "worker_summary_receipts_rejected",
        "projects_attempted",
        "projects_analyzed",
        "projects_completed",
        "projects_envelopes_received",
        "projects_with_errors",
        "projects_degraded",
        "project_timeouts",
        "project_crashes",
        "source_files",
        "call_index_symbols",
        "sink_sites",
        "raw_findings",
        "filtered_findings",
    )
    if any(type(block.get(field)) is not int for field in integer_fields):
        return False
    expected = {
        "engine_available": True,
        "source_files_discovered": source_count,
        "files_dispatched": 0,
        "files_intentionally_skipped": source_count,
        "skip_reason_counts": reasons,
        "parent_projects_prescanned": 0,
        "worker_summary_receipts_expected": 0,
        "worker_summary_receipts_received": 0,
        "worker_summary_receipts_rejected": 0,
        "intentional_skip_receipt": True,
        "projects_attempted": 0,
        "projects_analyzed": 0,
        "projects_completed": 0,
        "projects_envelopes_received": 0,
        "projects_with_errors": 0,
        "projects_degraded": 0,
        "project_timeouts": 0,
        "project_crashes": 0,
        "error_classes": {},
        "source_files": 0,
        "call_index_symbols": 0,
        "sink_sites": 0,
        "raw_findings": 0,
        "filtered_findings": 0,
        "confidence_breakdown": {"HIGH": 0, "MEDIUM": 0, "LOW": 0},
        "elapsed_seconds": 0.0,
        "degraded_classes": [],
        "timeout_detail_phases": {},
        "summary_captured": True,
        "status": _TS_INTENTIONAL_SKIP_STATUS,
        "degraded": False,
        "errors": [],
    }
    return type(block.get("elapsed_seconds")) is float and block == expected


def _validate_ts(
    block: dict[str, Any], label: str, source_count: int, problems: list[str]
) -> None:
    if not _require_keys(block, _REQUIRED_TS_KEYS, label, problems):
        return
    required = source_count > 0
    source_discovered = _count(block, "source_files_discovered", label, problems)
    files_dispatched = _count(block, "files_dispatched", label, problems)
    files_skipped = _count(block, "files_intentionally_skipped", label, problems)
    parent_projects = _count(block, "parent_projects_prescanned", label, problems)
    receipts_expected = _count(
        block, "worker_summary_receipts_expected", label, problems
    )
    receipts_received = _count(
        block, "worker_summary_receipts_received", label, problems
    )
    receipts_rejected = _count(
        block, "worker_summary_receipts_rejected", label, problems
    )
    attempted = _count(block, "projects_attempted", label, problems)
    analyzed = _count(block, "projects_analyzed", label, problems)
    completed = _count(block, "projects_completed", label, problems)
    envelopes = _count(block, "projects_envelopes_received", label, problems)
    source_files = _count(block, "source_files", label, problems)
    reasons = _counter_map(
        block["skip_reason_counts"], "skip_reason_counts", label, problems
    )
    accounting_invalid = (
        block["engine_available"] is not True
        or "intentional_skip_receipt" in block
        or source_discovered != source_count
        or files_dispatched <= 0
        or source_discovered != files_dispatched + files_skipped
        or reasons is None
        or set(reasons) != _TS_INTENTIONAL_SKIP_REASONS
        or (reasons is not None and sum(reasons.values()) != files_skipped)
        or receipts_received != receipts_expected
        or receipts_rejected != 0
        or receipts_expected > files_dispatched
        or analyzed != parent_projects + receipts_received
        or attempted != analyzed
        or source_files <= 0
    )
    if accounting_invalid:
        problems.append(f"{label}:source_dispatch_receipt_accounting_invalid")
    counters = {
        "errors": _count(block, "projects_with_errors", label, problems),
        "timeouts": _count(block, "project_timeouts", label, problems),
        "crashes": _count(block, "project_crashes", label, problems),
        "degraded": _count(block, "projects_degraded", label, problems),
    }
    _require_empty_string_list(
        block["degraded_classes"], "degraded_classes", label, problems
    )
    error_classes = _counter_map(
        block["error_classes"], "error_classes", label, problems
    )
    if error_classes:
        problems.append(
            f"{label}:error_classes_unhealthy={','.join(sorted(error_classes))}"
        )
    timeout_phases = _counter_map(
        block["timeout_detail_phases"], "timeout_detail_phases", label, problems
    )
    if timeout_phases:
        problems.append(f"{label}:timeout_detail_phases_nonempty")
    degrading_errors = _coverage_degrading_error_count(
        block["errors"],
        "errors",
        label,
        problems,
        warning_markers=(
            "degraded",
            "proof pass failed",
            "older than mg-ts-taint.ts",
            "invalid routed-file manifest",
            "routed-file manifest rejected",
            "tsconfig parse failure",
            "depth cap",
            "depth-cap",
            "global timeout",
            "timed out",
            "timeout",
        ),
    )
    status = block["status"]
    if (
        block["summary_captured"] is not True
        or block["degraded"] is not False
        or not isinstance(status, str)
        or status not in _HEALTHY_TS_STATUSES
        or (required and analyzed <= 0)
        or completed != analyzed
        or envelopes != analyzed
        or any(value != 0 for value in counters.values())
        or degrading_errors != 0
    ):
        detail = ",".join(f"{key}={value}" for key, value in counters.items())
        problems.append(
            f"{label}:analyzed={analyzed},completed={completed},envelopes={envelopes},{detail}"
        )


def _validate_ssa_payload(
    payload: dict[str, Any],
    label: str,
    problems: list[str],
    *,
    java_build_manifests: int | None = None,
    java_source_count: int | None = None,
    go_applicability: bool | None = None,
) -> int:
    _validate_empty_findings_go_receipt(
        payload,
        label,
        problems,
        go_applicability=go_applicability,
    )
    summary = payload.get("summary")
    engines = payload.get("ssa_engines")
    if not isinstance(summary, dict):
        problems.append(f"{label}:ssa_structure_invalid")
        return 0
    languages = summary.get("files_by_language")
    if not isinstance(languages, dict):
        problems.append(f"{label}:ssa_structure_invalid")
        return 0
    required_counts = {
        "go": _language_count(languages, ("go",), label, problems),
        "java": _language_count(languages, ("java",), label, problems),
        "csharp": _language_count(languages, ("csharp", "c#"), label, problems),
        "typescript": _language_count(languages, _TS_LANGUAGES, label, problems),
    }
    if engines is None:
        if "ssa_engines" not in payload:
            problems.append(f"{label}:ssa_structure_invalid")
        for engine, count in required_counts.items():
            if count > 0:
                problems.append(f"{label}:{engine}_summary_missing")
        return 0
    if not isinstance(engines, dict):
        problems.append(f"{label}:ssa_structure_invalid")
        return 0
    validated = 0
    for engine, count in required_counts.items():
        block = engines.get(engine)
        if not isinstance(block, dict):
            if count > 0:
                problems.append(f"{label}:{engine}_summary_missing")
            continue
        validated += 1
        required = count > 0
        engine_label = f"{label}:{engine}"
        if engine == "go":
            go_problems: list[str] = []
            _validate_go(block, engine_label, required, go_problems)
            if _is_exact_dapr_caller_fanout_disposition(
                payload, block, engine_label, go_problems
            ):
                print(
                    "NOTE: mg_dapr.dev.json:go: accepting the source-bound "
                    "S11 caller-fanout known-red disposition; "
                    "partial_recovered and caller_fanout_incomplete remain visible."
                )
            elif _is_exact_alloy_invalid_local_replacement_disposition(
                payload, block, engine_label, go_problems
            ):
                print(
                    "NOTE: mg_alloy.dev.json:go: accepting the dispositioned "
                    "Round1054 S21 invalid local-replacement known-red receipt; "
                    "partial_recovered and revision 000000000000 remain visible."
                )
            else:
                problems.extend(go_problems)
        elif engine == "java":
            # A manifest-free tree is the ONLY corpus on which the engine's
            # no_build_manifest verdict is a fact rather than a defect, and the
            # receipt must still be exact. `java_build_manifests is None` means
            # no census was supplied, so the fail-closed path is unchanged.
            manifest_free_corpus = (
                java_build_manifests == 0
                and java_source_count == count
                and _is_exact_java_no_manifest_receipt(block, count)
            )
            if (
                java_build_manifests == 0
                and java_source_count is not None
                and java_source_count != count
            ):
                problems.append(
                    f"{engine_label}:java_source_census={java_source_count} "
                    f"report_sources={count}"
                )
            if manifest_free_corpus:
                print(
                    f"NOTE: {engine_label}: accepting no_build_manifest — the "
                    f"scanned tree contains 0 Java build manifests, so "
                    f"project-level Java SSA is not applicable to it "
                    f"({block.get('projects_discovered')} root(s), "
                    f"{count} source file(s))."
                )
            else:
                _validate_java(block, engine_label, required, problems)
        elif engine == "csharp":
            expected_no_project = {
                "projects_discovered": 0,
                "projects_analyzed": 0,
                "projects_completed": 0,
                "projects_with_errors": 0,
                "project_timeouts": 0,
                "project_crashes": 0,
                "source_files": count,
                "health_status": "not_applicable_no_project_root",
                "status_breakdown": {"not_applicable_no_project_root": 1},
                "error_classes": {},
                "project_roles": {},
                "degraded_classes": [],
                "engine_available": True,
                "errors": [],
            }
            legacy_no_project = (
                required
                and block.get("health_status") == "not_applicable_no_project_root"
                and block == expected_no_project
            )
            if (
                block.get("health_status") == "not_applicable_no_project_root"
                and not legacy_no_project
                and "projectless_analysis_receipts" not in block
            ):
                problems.append(f"{engine_label}:no_project_receipt_invalid")
            if not legacy_no_project:
                _validate_csharp(block, engine_label, required, problems)
        else:
            intentional_skip = (
                block.get("status") == _TS_INTENTIONAL_SKIP_STATUS
                and _is_exact_ts_intentional_skip_receipt(block, count)
            )
            if (
                block.get("status") == _TS_INTENTIONAL_SKIP_STATUS
                and not intentional_skip
            ):
                problems.append(f"{engine_label}:intentional_skip_receipt_invalid")
            if not intentional_skip:
                _validate_ts(block, engine_label, count, problems)
    return validated


def coverage_tally_text(healths: dict[str, _contract.RepositoryHealth]) -> str:
    """The shard marker's coverage fields, from the public report's own verdict.

    ``ssa_receipts=valid`` states what the gate checked: every SSA receipt in
    the shard is exact (attributed gaps pass, unattributed or incoherent ones
    fail — the Round1033 allowed-class contract). The coverage fields are then
    counted by ``metricguard.core.ssa_health_contract.repository_health``, the
    function each public report's ``summary.scan_health_status`` and
    ``scan_health.degraded_components`` come from, so the marker and the
    reports cannot disagree: ``coverage_complete`` / ``public_degraded`` count
    REPORTS by status, ``coverage_gaps_attributed`` /
    ``coverage_gaps_unattributed`` count the listed GAPS (published degraded
    components) by whether the engine named where coverage was lost.
    """
    tallies = _contract.coverage_tallies(list(healths.values()))
    return (
        "ssa_receipts=valid "
        f"coverage_complete={tallies['coverage_complete']} "
        f"coverage_gaps_attributed={tallies['coverage_gaps_attributed']} "
        f"coverage_gaps_unattributed={tallies['coverage_gaps_unattributed']} "
        f"public_degraded={tallies['public_degraded']}"
    )


def validate(
    report_dir: Path,
    expected: int,
    source_root: Path | None = None,
) -> tuple[bool, str]:
    healthy, message, _ = validate_with_health(report_dir, expected, source_root)
    return healthy, message


def _validate_report_health(
    payload: dict[str, Any],
    dev_path: Path,
    source_root: Path | None,
) -> tuple[_contract.RepositoryHealth, list[str], int]:
    """Apply the shard's source and SSA checks to a loaded developer report."""
    health = _contract.repository_health(payload)
    problems: list[str] = []
    resolved_root, resolution_reason = (
        _report_source_root(dev_path, source_root)
        if source_root is not None
        else (None, None)
    )
    if source_root is not None and resolved_root is None:
        problems.append(f"{dev_path.name}:source_root_unresolvable:{resolution_reason}")
        return health, problems, 0
    census = resolved_root.census if resolved_root is not None else None
    blocks = _validate_ssa_payload(
        payload,
        dev_path.name,
        problems,
        java_build_manifests=census.java_build_manifests if census is not None else None,
        java_source_count=census.java_sources if census is not None else None,
        go_applicability=census.go_sources > 0 if census is not None else None,
    )
    return health, problems, blocks


def validate_with_health(
    report_dir: Path,
    expected: int,
    source_root: Path | None = None,
) -> tuple[bool, str, dict[str, _contract.RepositoryHealth]]:
    """:func:`validate`, plus each developer report's repository health."""
    problems: list[str] = []
    healths: dict[str, _contract.RepositoryHealth] = {}
    executives = sorted(report_dir.glob("mg_*_executive.md"))
    if len(executives) != expected:
        problems.append(f"executive_reports={len(executives)} expected={expected}")

    ssa_blocks = 0
    expected_json_paths: set[Path] = set()
    for executive in executives:
        stem = executive.name.removesuffix("_executive.md")
        public_path = report_dir / f"{stem}.json"
        dev_path = report_dir / f"{stem}.dev.json"
        expected_json_paths.update((public_path, dev_path))
        if not public_path.is_file():
            problems.append(f"{public_path.name}:missing")
        else:
            _load_json(public_path, problems)
        if not dev_path.is_file():
            problems.append(f"{dev_path.name}:missing")
            continue

        payload = _load_json(dev_path, problems)
        if payload is None:
            continue
        health, report_problems, report_blocks = _validate_report_health(
            payload, dev_path, source_root,
        )
        healths[dev_path.name] = health
        problems.extend(report_problems)
        ssa_blocks += report_blocks

    extra_json = sorted(set(report_dir.glob("mg_*.json")) - expected_json_paths)
    if extra_json:
        problems.append("unexpected_json=" + ",".join(path.name for path in extra_json[:20]))

    if problems:
        # Round1032 lesson: the former [:20] cap silently dropped 7 degraded
        # repos from the shard receipt (verdict unaffected, census misled).
        # Keep a bound against pathological blowups, but far above any real
        # per-shard problem population.
        return False, "unhealthy " + ";".join(problems[:200]), healths
    return (
        True,
        f"healthy reports={len(executives)} ssa_blocks={ssa_blocks} "
        f"{coverage_tally_text(healths)}",
        healths,
    )


def validate_single_report(
    path: Path, source_root: Path | None = None
) -> tuple[bool, str]:
    problems: list[str] = []
    java_build_manifests: int | None = None
    report_root: Path | None = None
    go_applicability: bool | None = None
    java_source_count: int | None = None
    if source_root is not None:
        resolved_root, resolution_reason = _report_source_root(
            path, source_root, direct_tree=True
        )
        if resolved_root is None:
            return (
                False,
                f"unhealthy {path.name}:source_root_unresolvable:"
                f"{resolution_reason}",
            )
        report_root = resolved_root.root
        census = resolved_root.census
        java_build_manifests = census.java_build_manifests
        java_source_count = census.java_sources
        go_applicability = census.go_sources > 0
        print(
            f"source census: {report_root} carries "
            f"{java_build_manifests} Java build manifest(s), "
            f"{census.go_sources} Go source file(s), "
            f"{java_source_count} Java source file(s)"
        )
    payload = _load_json(path, problems)
    if payload is not None:
        _validate_ssa_payload(
            payload,
            path.name,
            problems,
            java_build_manifests=java_build_manifests,
            java_source_count=java_source_count,
            go_applicability=go_applicability,
        )
    if problems:
        return False, "unhealthy " + ";".join(problems[:20])
    return True, "healthy single_report=1"


def validate_developer_reports(
    report_dir: Path, expected: int | None = None
) -> tuple[bool, str]:
    """Replay a shard's SSA health from its immutable developer reports only."""
    healthy, message, _ = validate_developer_reports_with_health(report_dir, expected)
    return healthy, message


def validate_developer_reports_with_health(
    report_dir: Path, expected: int | None = None
) -> tuple[bool, str, dict[str, _contract.RepositoryHealth]]:
    """:func:`validate_developer_reports`, plus each report's repository health."""
    problems: list[str] = []
    healths: dict[str, _contract.RepositoryHealth] = {}
    candidates = report_dir.glob("mg_*.dev.json")
    reports = sorted(
        (
            path
            for path in candidates
            if not path.with_name(
                path.name.removesuffix(".json") + ".dev.json"
            ).is_file()
        ),
        key=lambda path: path.name.removesuffix(".dev.json"),
    )
    ssa_blocks = 0
    if expected is not None and len(reports) != expected:
        problems.append(f"developer_reports={len(reports)} expected={expected}")
    for path in reports:
        payload = _load_json(path, problems)
        if payload is not None:
            healths[path.name] = _contract.repository_health(payload)
            ssa_blocks += _validate_ssa_payload(payload, path.name, problems)
    if problems:
        return False, "unhealthy " + ";".join(problems[:200]), healths
    return (
        True,
        f"healthy developer_reports={len(reports)} ssa_blocks={ssa_blocks} "
        f"{coverage_tally_text(healths)}",
        healths,
    )


def main() -> int:
    parser = argparse.ArgumentParser()
    parser.add_argument("report_dir", type=Path, nargs="?")
    parser.add_argument("expected", type=int, nargs="?")
    parser.add_argument("--single-report", type=Path)
    parser.add_argument("--developer-reports", type=Path)
    parser.add_argument("--expected-developer-reports", type=int)
    parser.add_argument(
        "--source-root",
        type=Path,
        help=(
            "tree the report was produced from. Enables Java build-manifest and "
            "source-backed Go applicability censuses; omitted source evidence "
            "leaves erased applicability explicitly unknown."
        ),
    )
    args = parser.parse_args()
    if args.single_report is not None and args.developer_reports is not None:
        parser.error("--single-report and --developer-reports are mutually exclusive")
    if args.source_root is not None:
        if args.single_report is None and args.report_dir is None:
            parser.error("--source-root requires a report input")
        if not args.source_root.is_dir():
            parser.error(f"--source-root is not a directory: {args.source_root}")
    if args.single_report is not None:
        if args.report_dir is not None or args.expected is not None:
            parser.error("--single-report cannot be combined with shard arguments")
        healthy, message = validate_single_report(args.single_report, args.source_root)
        print(message)
        return 0 if healthy else 1
    if args.developer_reports is not None:
        if args.report_dir is not None or args.expected is not None:
            parser.error("--developer-reports cannot be combined with shard arguments")
        if args.source_root is not None:
            parser.error("--source-root cannot be combined with --developer-reports")
        if (
            args.expected_developer_reports is not None
            and args.expected_developer_reports < 1
        ):
            parser.error("--expected-developer-reports must be positive")
        healthy, message = validate_developer_reports(
            args.developer_reports, args.expected_developer_reports
        )
        print(message)
        return 0 if healthy else 1
    if args.expected_developer_reports is not None:
        parser.error("--expected-developer-reports requires --developer-reports")
    if args.report_dir is None or args.expected is None:
        parser.error("report_dir and expected are required")
    if args.expected < 1:
        parser.error("expected must be positive")
    healthy, message = validate(args.report_dir, args.expected, args.source_root)
    print(message)
    return 0 if healthy else 1


if __name__ == "__main__":
    raise SystemExit(main())
