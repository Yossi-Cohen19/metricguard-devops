#!/usr/bin/env python3
"""Fail closed unless an EC2 shard has exact, healthy SSA reports."""

from __future__ import annotations

import argparse
import json
import re
from pathlib import Path
from typing import Any

_TS_LANGUAGES = ("typescript", "javascript")
_TS_INTENTIONAL_SKIP_REASONS = {
    "generated_hashed_bundle",
    "minified_line_density",
}
_TS_INTENTIONAL_SKIP_STATUS = "not_applicable_intentionally_skipped"
_HEALTHY_TS_STATUSES = {
    "no_sink_sites",
    "sinks_found_no_taint_findings",
    "findings_emitted",
}
_HEALTHY_GO_STATUSES = {
    "healthy",
    "not_applicable_no_module_root",
    "no_metric_imports",
    "test_example_skip",
    "template_module_skip",
    "nonproduction_build_tag_skip",
}
_BENIGN_GO_SKIP_STATUSES = {
    "no_metric_imports",
    "test_example_skip",
    "template_module_skip",
    "nonproduction_build_tag_skip",
}
_HEALTHY_JAVA_STATUSES = {
    "not_applicable_no_project_root",
    "not_applicable_no_metric_import",
    "healthy",
    "no_metric_import",
    "no_sink_candidates",
    "sink_candidates_no_flows",
}
# Round1033 allowed-class contract (C# precedent extended to Go/Java):
# a proof-bound structured degradation stays VISIBLE (raw counters and named
# status keep counting it) but validates healthy when — and only when — every
# claimed unit carries a coherent proof entry. Near-miss (missing/invalid
# proof field, count mismatch, duplicate unit) stays unhealthy.
_ALLOWED_GO_DEGRADED_STATUSES = {"upstream_type_broken", "generated_sources_absent"}
_GO_UPSTREAM_WARNING_PREFIX = "Go SSA module upstream type-broken ("
# The analyzer's production-type-error warning is the EVIDENCE the
# `upstream_type_broken` class is built on, and the class's eligibility check
# requires the module to carry it — so an accepted module can never exist
# without it. It carries the bare word "degraded", so the generic degraded
# detector would otherwise veto the very class it evidences. Discount it
# against the positive proof, one entry per accepted module and never more.
_GO_UPSTREAM_EVIDENCE_MARKER = "production package(s) carry type-check errors"
_GO_GENERATED_WARNING_PREFIX = "Go SSA module generated sources absent ("
_ALLOWED_JAVA_DEGRADED_STATUSES = {
    "reactor_unresolvable_cold_host",
    "build_toolchain_unavailable",
}
_JAVA_TOOLCHAIN_BUILD_SYSTEMS = {"gradle", "bazel", "ant", "sbt", "android"}
_HEALTHY_CSHARP_STATUSES = {
    "healthy",
    "not_applicable_no_project_root",
    "no_sink_candidates",
    "sink_candidates_no_flows",
    "template_coverage_warning",
    "nonproduction_coverage_warning",
}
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


def _coherent_java_allowed_counts(
    block: dict[str, Any], label: str, problems: list[str]
) -> dict[str, int]:
    """Count coherent ``allowed_degraded_projects`` proof entries per class.

    Incoherent entries record a problem (fail-closed near-miss handling).
    """
    counts = {status: 0 for status in _ALLOWED_JAVA_DEGRADED_STATUSES}
    raw = block.get("allowed_degraded_projects")
    if raw is None:
        return counts
    if not isinstance(raw, list):
        problems.append(f"{label}:allowed_degraded_projects=invalid")
        return counts
    seen: set[tuple[str, str]] = set()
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
            or (status_class, project) in seen
        ):
            problems.append(f"{entry_label}=incoherent")
            continue
        if status_class == "reactor_unresolvable_cold_host":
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
            proof_ok = (
                entry.get("build_system") in _JAVA_TOOLCHAIN_BUILD_SYSTEMS
                and isinstance(entry.get("requirement_evidence"), str)
                and entry["requirement_evidence"].strip()
                and isinstance(entry.get("host_jdk"), str)
                and entry["host_jdk"].strip()
            )
        if not proof_ok:
            problems.append(f"{entry_label}=incoherent")
            continue
        seen.add((status_class, project))
        counts[status_class] += 1
    return counts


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
    health = block["health_status"]
    health_counts = _counter_map(health, "health_status", label, problems)
    health_total = 0
    healthy_modules = 0
    benign_skips = 0
    upstream_claims = 0
    generated_claims = 0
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
    upstream_accepted = (
        upstream_claims if upstream_claims == upstream_coherent else -1
    )
    generated_accepted = (
        generated_claims if generated_claims == generated_coherent else -1
    )
    allowed_accepted = (
        upstream_accepted + generated_accepted
        if upstream_accepted >= 0 and generated_accepted >= 0
        else -1
    )
    analysis = block["analysis_status"]
    statuses = [] if analysis in (None, "") else analysis if isinstance(analysis, list) else [analysis]
    allowed_analysis = _HEALTHY_GO_STATUSES | {"ok"}
    if upstream_accepted > 0:
        allowed_analysis = allowed_analysis | {"upstream_type_broken"}
    if generated_accepted > 0:
        allowed_analysis = allowed_analysis | {"generated_sources_absent"}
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


def _validate_project_engine(
    block: dict[str, Any],
    label: str,
    required: bool,
    healthy_statuses: set[str],
    problems: list[str],
    *,
    allow_project_errors: bool = False,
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
        or completed != analyzed
        or any(value != 0 for value in counters.values())
        or bool(block.get("degraded_classes"))
    ):
        problems.append(f"{label}:analyzed={analyzed},completed={completed}")
    return analyzed, completed


def _validate_java(
    block: dict[str, Any], label: str, required: bool, problems: list[str]
) -> None:
    if not _require_keys(block, _REQUIRED_JAVA_KEYS, label, problems):
        return
    # Allowed-class proofs must be established BEFORE the generic project
    # validation: a repo whose only degradations are coherent proof-bound
    # allowed classes may carry that class as its repo-level health_status.
    allowed_counts = _coherent_java_allowed_counts(block, label, problems)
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
    analyzed, _ = _validate_project_engine(
        block,
        label,
        False,
        _HEALTHY_JAVA_STATUSES | accepted_statuses,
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
        # (never zeroed); the validator accepts the classpath counter only
        # when it matches the coherent allowed population exactly.
        partial_classpath_count = error_classes.get("partial_classpath", 0)
        if partial_classpath_count:
            if partial_classpath_count == allowed_accepted_total:
                allowed_error_classes.add("partial_classpath")
            else:
                problems.append(
                    f"{label}:partial_classpath_receipt_mismatch="
                    f"count:{partial_classpath_count},allowed:{allowed_accepted_total}"
                )
        invalid_classes = {
            error_class
            for error_class in error_classes
            if error_class not in allowed_error_classes
        }
        if invalid_classes:
            problems.append(
                f"{label}:error_classes_unhealthy={','.join(sorted(invalid_classes))}"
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
    )
    if degrading_errors != 0:
        problems.append(f"{label}:coverage_degrading_errors={degrading_errors}")
    if required and discovered <= 0:
        problems.append(f"{label}:projects_discovered={discovered}")
    if analyzed > 0 and source_files <= 0:
        problems.append(f"{label}:source_files={source_files}")
    if projects_degraded != allowed_accepted_total or any(
        value != 0 for value in counters.values()
    ):
        problems.append(f"{label}:java_degraded_counters")
    if batch_crashes > 0 and recovered_bindings <= 0:
        problems.append(f"{label}:jdt_crash_unrecovered")


def _validate_csharp(
    block: dict[str, Any], label: str, required: bool, problems: list[str]
) -> None:
    if not _require_keys(block, _REQUIRED_CSHARP_KEYS, label, problems):
        return
    analyzed, _ = _validate_project_engine(
        block,
        label,
        required,
        _HEALTHY_CSHARP_STATUSES,
        problems,
        allow_project_errors=True,
    )
    project_errors = _count(block, "projects_with_errors", label, problems)
    source_files = _count(block, "source_files", label, problems)
    if required and source_files <= 0:
        problems.append(f"{label}:source_files={source_files}")
    statuses = _counter_map(block["status_breakdown"], "status_breakdown", label, problems)
    warning_projects = -1
    if statuses is not None:
        if sum(statuses.values()) != analyzed:
            problems.append(f"{label}:status_breakdown_mismatch")
        invalid_statuses = {
            status
            for status in statuses
            if status not in _HEALTHY_CSHARP_STATUSES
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
        if project_errors > warning_projects:
            problems.append(f"{label}:project_errors_unaccounted")
    roles = _counter_map(block["project_roles"], "project_roles", label, problems)
    if roles is not None and sum(roles.values()) != analyzed:
        problems.append(f"{label}:project_roles_mismatch")
    if roles is not None and set(roles) - _PROJECT_ROLES:
        problems.append(f"{label}:project_roles_unknown")
    error_classes = _counter_map(
        block["error_classes"], "error_classes", label, problems
    )
    allowed_template_warning_indexes: set[int] = set()
    if error_classes is not None:
        invalid_classes = {
            error_class
            for error_class in error_classes
            if error_class not in _ALLOWED_CSHARP_ERROR_CLASSES
        }
        if invalid_classes:
            problems.append(
                f"{label}:error_classes_unhealthy={','.join(sorted(invalid_classes))}"
            )
        nonproduction_error_count = sum(
            count
            for error_class, count in error_classes.items()
            if error_class != "build_policy_diagnostic"
        )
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
    degrading_errors = _coverage_degrading_error_count(
        block["errors"],
        "errors",
        label,
        problems,
        allowed_warning_indexes=allowed_template_warning_indexes,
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


def _validate_ssa_payload(payload: dict[str, Any], label: str, problems: list[str]) -> int:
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
            _validate_go(block, engine_label, required, problems)
        elif engine == "java":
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
            no_project = (
                required
                and block.get("health_status") == "not_applicable_no_project_root"
                and block == expected_no_project
            )
            if (
                block.get("health_status") == "not_applicable_no_project_root"
                and not no_project
            ):
                problems.append(f"{engine_label}:no_project_receipt_invalid")
            if not no_project:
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


def validate(report_dir: Path, expected: int) -> tuple[bool, str]:
    problems: list[str] = []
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
        ssa_blocks += _validate_ssa_payload(payload, dev_path.name, problems)

    extra_json = sorted(set(report_dir.glob("mg_*.json")) - expected_json_paths)
    if extra_json:
        problems.append("unexpected_json=" + ",".join(path.name for path in extra_json[:20]))

    if problems:
        # Round1032 lesson: the former [:20] cap silently dropped 7 degraded
        # repos from the shard receipt (verdict unaffected, census misled).
        # Keep a bound against pathological blowups, but far above any real
        # per-shard problem population.
        return False, "unhealthy " + ";".join(problems[:200])
    return True, f"healthy reports={len(executives)} ssa_blocks={ssa_blocks}"


def validate_single_report(path: Path) -> tuple[bool, str]:
    problems: list[str] = []
    payload = _load_json(path, problems)
    if payload is not None:
        _validate_ssa_payload(payload, path.name, problems)
    if problems:
        return False, "unhealthy " + ";".join(problems[:20])
    return True, "healthy single_report=1"


def main() -> int:
    parser = argparse.ArgumentParser()
    parser.add_argument("report_dir", type=Path, nargs="?")
    parser.add_argument("expected", type=int, nargs="?")
    parser.add_argument("--single-report", type=Path)
    args = parser.parse_args()
    if args.single_report is not None:
        if args.report_dir is not None or args.expected is not None:
            parser.error("--single-report cannot be combined with shard arguments")
        healthy, message = validate_single_report(args.single_report)
        print(message)
        return 0 if healthy else 1
    if args.report_dir is None or args.expected is None:
        parser.error("report_dir and expected are required")
    if args.expected < 1:
        parser.error("expected must be positive")
    healthy, message = validate(args.report_dir, args.expected)
    print(message)
    return 0 if healthy else 1


if __name__ == "__main__":
    raise SystemExit(main())
