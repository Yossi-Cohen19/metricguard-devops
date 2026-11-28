#!/usr/bin/env python3
"""Build a logs-only round census; never open scan reports.

Examples: round_census_report.py round1058 --local ./synced --compare ./round1057
          round_census_report.py round1059 --live
Missing telemetry is null/unknown, never an inferred healthy or zero measurement.
The census starts on the standard library alone. Two shared readers are loaded
on first use: the launcher's report-name rule (generate_active_findings_weights)
for repositories that never started, and the terminal-marker decoder
(public_report_corpus); both import the engine's report-kind module. Without
them those rows and marker messages are left out and the census says so.
"""

from __future__ import annotations

import argparse
import csv
import hashlib
import json
import re
import subprocess
import sys
import time
from collections import Counter, defaultdict
from datetime import UTC, datetime
from pathlib import Path
from typing import Any

# Direct execution from the checkout as well as imports in tests; stdlib only
# at import time (shared_readers below loads the rest on first use).
if __package__ in (None, ""):
    sys.path.insert(0, str(Path(__file__).resolve().parents[2]))

from scripts.triage.extract_engine_phase_logs import clean_lines, extract_records

BUCKET = "metricguard-mega-scans-REDACTED"
PLAN_SCHEMA = "metricguard.round_plan.v1"
LAUNCHER = Path(__file__).with_name("open_ec2_active_findings_scan.sh")
_SHARED: dict[str, Any] = {}


def shared_readers(issues: list[str]) -> dict[str, Any] | None:
    """The shared marker decoder and report-name rule, or None (recorded) when unavailable."""
    if not _SHARED:
        try:
            from scripts.audit.public_report_corpus import (
                mixed_on_disk,
                mixed_report_prefix,
                shard_marker_message,
            )
            from scripts.ec2.generate_active_findings_weights import (
                pinned_collision_names,
                report_names,
            )
        except Exception as exc:
            # Importing them imports the engine package, whose module-level code
            # can fail in more ways than a missing dependency (ImportError): its
            # configuration and build-info loaders raise their own errors. Any of
            # them degrades the census explicitly (recorded here, printed on
            # stdout and in the Markdown header), never silently.
            _SHARED["error"] = f"{type(exc).__name__}: {exc}"
        else:
            _SHARED.update(
                marker_message=shard_marker_message,
                mixed_on_disk=mixed_on_disk,
                mixed_report_prefix=mixed_report_prefix,
                report_names=report_names,
                pinned_collision_names=pinned_collision_names,
            )
    if "error" in _SHARED:
        note = (
            "shared readers unavailable (" + _SHARED["error"] + "): repositories that never "
            "started and terminal-marker messages are not listed"
        )
        if note not in issues:
            issues.append(note)
        return None
    return _SHARED


INCLUDES = (
    "*/*.scan_log",
    "*/shard-S*.log",
    "*/scan_task_slow_census.jsonl",
    "*/heartbeat.json",
    "*/repo_status.json",
    "*/_DONE",
    "*/_FAILED",
    "*/_LAUNCH",
    "*/_UPLOAD_FAILED",
    "*/_SPOT_INTERRUPTED",
    "*/_FINISHED_WITH_EXCEPTIONS",
    "*/repo_shas.json",
    "*/ssa_health.txt",
    "*/*.python-stacks.txt",
    "*/*.stacks.json",
    "_corpus.txt",
    "_ssm_status.txt",
    "repos.txt",
    "plan.json",
    "*/_corpus.txt",
    "*/repos.txt",
    "*/plan.json",
    "*/_ssm_status.txt",
    "*/current.scan_log",
    "*/current.scan_log.meta.json",
    "*/ui_state.json",
    "*stall_monitor*.log",
)
MIXED_MARKER = "_FINISHED_WITH_EXCEPTIONS"
TERMINALS = ("_DONE", "_FAILED", "_UPLOAD_FAILED", "_SPOT_INTERRUPTED", MIXED_MARKER)
FIELD_RE = re.compile(r"(?:^|\s)([a-z][a-z0-9_]*)=(.*?)(?=\s[a-z][a-z0-9_]*=|$)")
LANGUAGES = {
    "GO": "go",
    "PY": "python",
    "TS": "typescript",
    "JS": "javascript",
    "CS": "csharp",
    "JAVA": "java",
    "RS": "rust",
    "RB": "ruby",
    "EX": "elixir",
    "CPP": "cpp",
    "C": "c",
    "KT": "kotlin",
    "YAML": "yaml",
    "JSON": "json",
    "HCL": "hcl",
    "SH": "shell",
}
EXT_LANGUAGES = {
    ".go": "go",
    ".py": "python",
    ".ts": "typescript",
    ".tsx": "typescript",
    ".js": "javascript",
    ".jsx": "javascript",
    ".cs": "csharp",
    ".java": "java",
    ".rs": "rust",
    ".ex": "elixir",
    ".exs": "elixir",
    ".rb": "ruby",
    ".kt": "kotlin",
}
WORKERS = {
    "semgrep_l1_complete": "semgrep",
    "dfa_l2_complete": "dfa",
    "ssa_worker_complete": "ssa",
    "cloud_worker_complete": "cloud",
}


def fields(record: str) -> dict[str, str]:
    result = {}
    for match in FIELD_RE.finditer(record):
        key = match[1]
        # Inventory progress prints BOTH total=<clock>s and total=<items>.
        # Keep the clock and retain the payload separately.
        if key in result:
            key = "payload_" + key
        result[key] = match[2].strip().strip("'\"")
    return result


def number(value: Any) -> float | None:
    try:
        result = float(str(value).removesuffix("s"))
        return result if result >= 0 and result < float("inf") else None
    except (TypeError, ValueError):
        return None


def n(row: dict[str, Any], key: str, default: float = 0) -> float:
    value = number(row.get(key))
    return default if value is None else value


def language(rule: str, file: str = "") -> str:
    parts = rule.split("-")
    prefix = LANGUAGES.get(parts[1]) if len(parts) > 1 else None
    if len(parts) > 2 and parts[1] == "STAT":
        prefix = LANGUAGES.get(parts[2])
    return prefix or EXT_LANGUAGES.get(Path(file).suffix, "unknown")


def read_json(path: Path, issues: list[str]) -> Any:
    try:
        return json.loads(path.read_text(encoding="utf-8"))
    except (OSError, ValueError) as exc:
        issues.append(f"{path}: {exc}")
        return None


def preference(path: Path, root: Path) -> tuple[int, str, str]:
    """Lane's logs-only policy: root, newest in-progress, newest failed copy.

    Report-pair acceptance from public_report_corpus is intentionally inapplicable:
    it requires opening reports and ranks failed diagnostic pairs differently.
    A selected log remains diagnostic evidence, never canonical acceptance.
    """
    attempts = [p for p in path.relative_to(root).parts if p.startswith("attempt-")]
    attempt = attempts[0] if attempts else ""
    rank = 0 if not attempt else (2 if attempt.endswith("-failed") else 1)
    # Reverse attempt ordering explicitly at selection time; paths break ties.
    return rank, attempt, str(path)


def choose(paths: list[Path], root: Path) -> Path:
    rank = min(preference(p, root)[0] for p in paths)
    pool = [p for p in paths if preference(p, root)[0] == rank]
    latest = max(preference(p, root)[1] for p in pool)
    return min((p for p in pool if preference(p, root)[1] == latest), key=str)


def selected_files(root: Path, pattern: str) -> dict[str, tuple[Path, int]]:
    candidates: dict[str, list[Path]] = defaultdict(list)
    for path in root.rglob(pattern):
        if path.is_file():
            candidates[path.name].append(path)
    return {name: (choose(paths, root), len(paths) - 1) for name, paths in candidates.items()}


def mechanism(phase: str) -> str:
    if phase.startswith("signal_classification"):
        return "signal_classification"
    if phase.startswith("prescan_"):
        return "prescans"
    if phase in {
        "worker_pool_complete",
        "worker_scan_complete",
        "worker_scheduler_ready",
        "worker_progress",
    }:
        return "worker_pool"
    if phase.startswith("postworker_import_gate"):
        return "postworker_import_gate"
    if phase.startswith("classification_proof_inventory"):
        return "classification_proof_inventory"
    if phase.startswith("postclass"):
        return "postclassification_fences"
    return phase


def owner(name: str) -> str:
    if name.startswith("worker_engine:"):
        return {
            "semgrep": "PERF-SEMGREP",
            "ssa": "PERF-SSA-WORKER",
        }.get(name.split(":", 1)[1], "UNOWNED: no worker-engine assignment in Wave 2 map")
    if name.startswith("classification_language:"):
        return {
            "go": "PERF-GO",
            "typescript": "PERF-TS",
            "javascript": "PERF-TS",
            "java": "PERF-JAVA",
            "rust": "PERF-RUST",
            "csharp": "PERF-CS",
            "elixir": "PERF-EX",
        }.get(name.split(":", 1)[1], "UNOWNED: recogniser or shared-dispatch split unknown")
    if name == "signal_classification":
        return (
            "UNOWNED aggregate: shared dispatch PERF-GO; language bounds below; exact split unknown"
        )
    if name == "worker_pool":
        return "UNOWNED aggregate: engine task shares below overlap; wall split unknown"
    if name == "postworker_import_gate":
        return "PERF-GATE"
    if name in {"classification_proof_inventory", "postclassification_fences"}:
        return "PERF-EX"
    if name.startswith("json_") or name in {"outputs_complete", "output_start"}:
        return "PERF-GO"
    if name == "prescans":
        return "UNOWNED: aggregate prescans require per-language attribution (PERF-PRESCAN remit)"
    return "UNOWNED: no exact mechanism assignment in Wave 2 ownership map"


def parse_repo(path: Path, repo: str, shard: str, *, truncated: bool = False) -> dict[str, Any]:
    phases: Counter[str] = Counter()
    counts: Counter[str] = Counter()
    gaps: Counter[str] = Counter()
    workers: dict[str, dict[str, str]] = {}
    prescans: dict[str, float] = {}
    units: list[dict[str, str]] = []
    progress: list[dict[str, str]] = []
    slow_rows: list[dict[str, Any]] = []
    tasks: list[dict[str, Any]] = []
    totals: dict[str, str] = {}
    previous_total = 0.0
    previous_phase = "CLI start"
    intervals: list[tuple[float, float, str]] = []
    last: dict[str, str] = {}
    anomalies: list[str] = []
    for record in extract_records(path):
        marker = record.split(" ", 1)[0]
        row = fields(record)
        if marker == "SCAN_PHASE":
            phase = row.get("phase", "unknown")
            counts[phase] += 1
            delta = number(row.get("delta"))
            total = number(row.get("total"))
            if delta is not None:
                phases[phase] += delta
            if total is not None:
                if total + 0.005 < previous_total:
                    anomalies.append(f"phase clock moved backwards: {previous_phase} -> {phase}")
                if delta is not None and delta > 0:
                    intervals.append((max(0, total - delta), total, phase))
                previous_total = total
                previous_phase = phase
            last = row
            if phase in WORKERS:
                workers[WORKERS[phase]] = row
            if phase == "prescan_all_complete":
                prescans = {
                    lang: n(row, f"{lang}_ms") / 1000
                    for lang in ("go", "ts", "cs", "java", "py")
                    if number(row.get(f"{lang}_ms")) is not None
                }
            if phase == "prescan_unit_timing":
                units.append(row)
            if phase == "signal_classification_progress":
                progress.append(row)
            if phase == "signal_classification_complete":
                totals = row
        elif marker == "SCAN_CLASSIFY_SLOW":
            slow_rows.append(
                {
                    **row,
                    "repo": repo,
                    "shard": shard,
                    "language": language(row.get("rule", ""), row.get("file", "")),
                }
            )
        elif marker == "SCAN_TASK_SLOW":
            tasks.append({**row, "repo": repo, "shard": shard})
    # Observational progress emits delta=0 without resetting the enclosing
    # timer (cli._scan_phase_progress). Its apparent gap is covered by the
    # later completion's delta. Union intervals before charging any gap.
    missing_prefix = (
        min((start for start, _, _ in intervals), default=previous_total) if truncated else 0
    )
    covered, prior = missing_prefix, "CLI start"
    for start, end, phase in sorted(intervals):
        if start - covered > 0.005:
            gaps[f"{prior} -> {phase}"] += start - covered
        if end > covered:
            covered, prior = end, phase
    if previous_total - covered > 0.005:
        gaps[f"{prior} -> {previous_phase} (open interval)"] += previous_total - covered
    # Per-language exact observed rows only. Progress intervals spanning >1 row
    # cannot be assigned to the last rule's language. Preserve them as unknown.
    observed: dict[int, dict[str, Any]] = {}
    for row in slow_rows:
        observed[int(n(row, "row", -1))] = {
            "language": row["language"],
            "seconds": n(row, "elapsed_ms") / 1000,
        }
    old_processed, old_elapsed = 0, 0.0
    for row in progress:
        processed, elapsed = int(n(row, "processed")), n(row, "phase_elapsed_s")
        if processed - old_processed == 1 and processed not in observed:
            observed[processed] = {
                "language": language(row.get("last_rule_id", ""), row.get("last_file", "")),
                "seconds": max(0, elapsed - old_elapsed),
            }
        old_processed, old_elapsed = processed, elapsed
    classified = int(n(totals, "iter_findings_loop", n(totals, "findings", old_processed)))
    class_seconds = number(totals.get("iter_time_row_ms"))
    class_seconds = class_seconds / 1000 if class_seconds is not None else old_elapsed
    langs: dict[str, dict[str, float]] = defaultdict(lambda: {"rows": 0, "seconds": 0.0})
    for row in observed.values():
        langs[row["language"]]["rows"] += 1
        langs[row["language"]]["seconds"] += row["seconds"]
    langs["unknown"]["rows"] += max(0, classified - len(observed))
    langs["unknown"]["seconds"] += max(
        0, class_seconds - sum(r["seconds"] for r in observed.values())
    )
    return {
        "repo": repo,
        "shard": shard,
        "log": str(path),
        "phase_seconds": dict(phases),
        "phase_counts": dict(counts),
        "gaps": dict(gaps),
        "last_phase": last,
        "workers": workers,
        "prescans": prescans,
        "prescan_units": units,
        "classification": {
            "rows": classified,
            "seconds": class_seconds,
            "complete": bool(totals),
            "counters": totals,
            "languages": dict(langs),
        },
        "progress": progress[-2:],
        "slow_rows": slow_rows,
        "slow_tasks": tasks,
        "covered_phase_seconds": sum(phases.values()),
        "missing_prefix_seconds": missing_prefix if truncated else None,
        "anomalies": anomalies,
        "result": {},
        "status": "UNKNOWN",
        "exit_code": None,
    }


def stack_dumps(path: Path) -> list[dict[str, Any]]:
    """Extract each watchdog block once, retaining innermost frame per thread.

    Wrapper heartbeats replay the entire cumulative watchdog file. Use block
    content as the identity within a selected stream; never count root/live
    mirrors twice. Empty python-stacks files are absence of evidence.
    """
    text = "\n".join(clean_lines(path))
    blocks = re.findall(
        r"=== MetricGuard stall watchdog:.*?=== end stall watchdog dump ===", text, re.S
    )
    is_json_stack = path.name.endswith(".stacks.json")
    if not blocks and ("File " in text or is_json_stack):
        if path.name.endswith(".python-stacks.txt"):
            # all_threads writes each thread once, with Current thread last.
            # Repeated IDs (or a header after Current thread) start a new dump;
            # splitting at every thread header would lose sibling frames.
            starts = [0]
            seen_threads: set[str] = set()
            had_current = False
            for match in re.finditer(r"(?m)^(Current thread|Thread) (0x[0-9a-fA-F]+)[^\n]*", text):
                if match[2] in seen_threads or had_current:
                    starts.append(match.start())
                    seen_threads.clear()
                seen_threads.add(match[2])
                had_current = match[1] == "Current thread"
            blocks = [text[a:b] for a, b in zip(starts, starts[1:] + [len(text)], strict=True)]
        else:
            blocks = [text]
    found = []
    unique_blocks = blocks if path.name.endswith(".python-stacks.txt") else dict.fromkeys(blocks)
    for block in unique_blocks:
        frames = []
        watchdog_frames = []
        for thread in re.split(r"(?:Current thread|Thread) 0x[^\n]*", block):
            metric_frames = re.findall(
                r'File "([^"]*metricguard[^\"]*)", line (\d+) in ([^\n]+)', thread, re.I
            )
            if metric_frames:
                frame = ":".join(metric_frames[0])
                if "/stall_watchdog.py:" in frame:
                    watchdog_frames.append(frame)
                else:
                    frames.append(frame)
        if not frames and is_json_stack:
            frames = [line.strip() for line in block.splitlines() if "metricguard/" in line][:5]
        if frames or "stall watchdog" in block or is_json_stack:
            found.append(
                {
                    "source": str(path),
                    "header": block.splitlines()[0],
                    "innermost_frames": frames,
                    "watchdog_thread_frames": watchdog_frames,
                    "body": block,
                }
            )
    if path.name.endswith((".python-stacks.txt", ".stacks.json")):
        captured_at = None
        if is_json_stack:
            # Kernel-stack text can follow the first JSON metadata line.
            try:
                metadata = json.loads(text.splitlines()[0])
            except (ValueError, IndexError):
                metadata = None
            if isinstance(metadata, dict):
                captured_at = timestamp(metadata.get("captured_at"))
        for index, dump in enumerate(found):
            dump["repo"] = path.name.removesuffix(".python-stacks.txt").removesuffix(".stacks.json")
            dump["sample_time"] = captured_at if captured_at is not None else path.stat().st_mtime
            dump["sample_time_basis"] = "captured_at" if captured_at is not None else "file_mtime"
            dump["sample_index"] = index
    return found


def timestamp(value: Any) -> float | None:
    numeric = number(value)
    if numeric is not None:
        return numeric
    try:
        return datetime.fromisoformat(str(value).replace("Z", "+00:00")).timestamp()
    except ValueError:
        return None


def read_plan(path: Path) -> dict[str, Any]:
    """The launcher's MG_PRINT_SPLIT_JSON plan; any other plan is refused.

    Another declared schema (the weight generator's plan.json is
    metricguard.round_two_step_plan.v1, without top-level shards) would
    otherwise give no plan weights and no expected-shard check, silently. An
    undeclared plan is read only when it has a shards list.
    """
    data = json.loads(path.read_text())
    schema = data.get("schema_version") if isinstance(data, dict) else None
    if (
        not isinstance(data, dict)
        or schema not in (None, PLAN_SCHEMA)
        or not isinstance(data.get("shards"), list)
    ):
        raise ValueError(
            f"plan {path} is schema {schema!r}, not {PLAN_SCHEMA} (the launcher's "
            "MG_PRINT_SPLIT_JSON plan, with a shards list)"
        )
    return data


def load_plan(path: Path | None) -> dict[str, float | None]:
    if path is None or not path.is_file():
        return {}
    data = read_plan(path)
    return {
        r["name"]: number(r.get("estimate_seconds"))
        for s in data.get("shards", [])
        for r in s.get("repos", [])
    }


def launcher_weights(path: Path) -> dict[str, float]:
    """Read positional shell literals without executing the launcher."""
    if not path.is_file():
        return {}
    text = path.read_text()
    repos = re.search(r"(?m)^REPOS=\((.*?)^\)", text, re.S)
    weights = re.search(r"(?m)^REPO_WEIGHTS_SEC=\((.*?)^\)", text, re.S)
    if repos is None or weights is None:
        return {}
    urls = re.findall(r'https://github\.com/[^\s"\']+', repos[1])
    values = re.findall(r"(?m)^\s*(\d+)\s*(?:#.*)?$", weights[1])
    if len(urls) != len(values):
        # Current launcher stores several literals on each line.
        values = re.sub(r"#.*", "", weights[1]).split()
    if len(urls) != len(values) or not all(v.isdigit() for v in values):
        return {}
    pairs = [u.rstrip("'\"").removesuffix(".git").split("/")[-2:] for u in urls]
    collisions = {name for name, count in Counter(p[1] for p in pairs).items() if count > 1}
    pinned = re.search(r'(?m)^PINNED_COLLISION_NAMES="([^"]*)"', text)
    if pinned:
        collisions.update(pinned[1].split())
    return {
        f"{org}-{name}" if name in collisions else name: float(v)
        for (org, name), v in zip(pairs, values, strict=True)
    }


def live_state(shard: dict[str, Any], repos: dict[str, Any], now: float) -> dict[str, Any]:
    hb = shard["heartbeat"] or {}
    state = str(hb.get("state", "")).upper()
    repo = hb.get("repo", "")
    entry = repos.get(repo, {})
    age = number(hb.get("last_progress_age_seconds"))
    updated = timestamp(hb.get("updated_at"))
    heartbeat_age = max(0, now - updated) if updated is not None else None
    # Stale heartbeat cannot claim a fresh progress sample.
    if age is not None and heartbeat_age is not None:
        age += heartbeat_age
    elapsed = number(hb.get("elapsed_seconds"))
    # A heartbeat without --repo (the shard wrapper between and after
    # repositories, health validation, source attribution) names the last
    # scanned repository with the phase's own elapsed time (stall_guard.py:
    # 162-168). The time is a repository's only while its row says RUNNING
    # (parse_round also marks RUNNING a repository whose row is absent,
    # unreadable or behind when the heartbeat is its own guard's), and never the
    # shard wrapper's (it writes only when the per-repository heartbeat is 25 s
    # old, stall_guard.py:158-161).
    repo_status = entry.get("status")
    running = repo_status == "RUNNING" and hb.get("phase") != "shard-wrapper"
    repo_elapsed = elapsed if running else None
    if running:
        repo_note = entry.get("status_note")
    elif repo_status == "RUNNING":
        repo_note = (
            "its row says RUNNING, but its guard no longer heartbeats (the shard wrapper does)"
        )
    else:
        repo_note = f"{repo_status or 'no status row'}; none running"
    planned = entry.get("planned_seconds")
    verdict, rule = "OK", "progress age <= 600 s and elapsed <= 2 x plan"
    if shard["terminal"]:
        verdict, rule = "TERMINAL", shard["terminal"]
    elif state in {"FAILED", "DONE", "UPLOAD_FAILED", "SPOT_INTERRUPTED"}:
        verdict, rule = state, f"heartbeat state={state}; terminal marker absent (unconfirmed)"
    elif state == "STALLED":
        verdict, rule = "STUCK", "heartbeat state=STALLED; terminal marker absent"
    elif age is None:
        verdict, rule = "UNKNOWN", "progress age unavailable"
    elif age > 600:
        verdict, rule = "STUCK", "progress age > 600 s (includes heartbeat staleness)"
    elif not running:
        # The row's status, or why a RUNNING row is not a run (a guard that died).
        said = repo_note if repo_status == "RUNNING" else (repo_status or "no status row")
        rule = (
            f"progress age <= 600 s; phase {hb.get('phase')} runs with no repository running "
            f"({repo or 'no repository'}: {said}); its elapsed time "
            "is the phase's, never a repository's"
        )
    elif repo_elapsed is not None and planned and repo_elapsed > 2 * planned:
        verdict, rule = "SLOW", "elapsed > 2 x planned seconds"
    elif planned is None:
        rule = "progress age <= 600 s; planned weight unknown, slowdown cannot_evaluate"
    progress = entry.get("progress", [])
    rate = eta = None
    if progress:
        last = progress[-1]
        prior = progress[-2] if len(progress) > 1 else {"processed": 0, "phase_elapsed_s": 0}
        dt = n(last, "phase_elapsed_s") - n(prior, "phase_elapsed_s")
        if dt > 0:
            rate = max(0, n(last, "processed") - n(prior, "processed")) / dt
            if rate > 0:
                eta = max(0, n(last, "findings_total") - n(last, "processed")) / rate
    repo_dumps = [dump for dump in shard["dumps"] if repo and dump.get("repo") == repo]
    latest_stack = max(
        repo_dumps,
        key=lambda dump: (dump["sample_time"], dump["sample_index"], dump["source"]),
        default=None,
    )
    return {
        "repo": repo,
        "repo_status": repo_status,
        "repo_running": running,
        "repo_note": repo_note,
        "phase": hb.get("phase"),
        # The repository's own run time; the phase's when none runs.
        "elapsed_seconds": repo_elapsed,
        "phase_elapsed_seconds": None if running else elapsed,
        "planned_seconds": planned,
        "progress_age_seconds": age,
        "heartbeat_age_seconds": heartbeat_age,
        "heartbeat_state": state or None,
        "verdict": verdict,
        "rule": rule,
        "latest_scan_phase": entry.get("last_phase"),
        "classification_rows_per_second": rate,
        "classification_eta_seconds": eta,
        "slow_rows": entry.get("slow_rows", [])[-10:],
        "slow_tasks": entry.get("slow_tasks", [])[-10:],
        "latest_stack": latest_stack,
    }


def blank_entry(repo: str, shard: str | None) -> dict[str, Any]:
    """A repository row with no log (yet): every measurement unknown."""
    return {
        "repo": repo,
        "shard": shard,
        "log": None,
        "phase_seconds": {},
        "phase_counts": {},
        "gaps": {},
        "result": {},
        "slow_rows": [],
        "slow_tasks": [],
        "workers": {},
        "prescans": {},
        "prescan_units": [],
        "classification": {},
        "progress": [],
        "last_phase": {},
    }


def not_started_entry(repo: str, shard: str | None, url: str, reason: str) -> dict[str, Any]:
    return {
        **blank_entry(repo, shard),
        "status": "NOT_STARTED",
        "exit_code": None,
        "state_elapsed_seconds": None,
        "scanned": False,
        "url": url,
        "not_started_reason": reason,
    }


def url_lines(path: Path, issues: list[str]) -> list[str]:
    """The URLs of a launcher list (_corpus.txt, repos.txt): printf '%s\\n' of its URLs."""
    urls = []
    for number, line in enumerate(path.read_text(errors="replace").splitlines(), 1):
        line = line.strip()
        if not line:
            continue
        if not re.fullmatch(r"https://[^\s/]+/[^\s/]+/[^\s/]+", line.rstrip("/")):
            issues.append(f"{path}:{number}: not a repository URL; ignored")
            continue
        urls.append(line)
    return urls


def round_report_names(root: Path, issues: list[str]) -> tuple[dict[str, str], list[str]]:
    """URL -> report name over the round's own URL list, and the corpus URLs.

    The launcher names reports by its COLLISION_NAMES rule over the list it
    launched (the round's _corpus.txt; every shard's repos.txt is a part of
    it): a basename under two orgs, or a pinned name, is org-prefixed. The rule
    is the weight generator's report_names with the launcher's
    PINNED_COLLISION_NAMES, never re-derived here.
    """
    corpus_path = root / "_corpus.txt"
    corpus = url_lines(corpus_path, issues) if corpus_path.is_file() else []
    listed = [
        url for path in sorted(root.glob("shard-S*/repos.txt")) for url in url_lines(path, issues)
    ]
    urls = list(dict.fromkeys(corpus + listed))
    shared = shared_readers(issues) if urls else None
    if shared is None:
        return {}, corpus
    try:
        pinned = shared["pinned_collision_names"](LAUNCHER.read_text())
        # report_names reads the basename before ".git", as the launcher's
        # basename "$_u" .git does for every corpus URL.
        ending = [
            url.rstrip("/") + ("" if url.rstrip("/").endswith(".git") else ".git") for url in urls
        ]
        names = shared["report_names"](ending, pinned)
    except (OSError, ValueError) as exc:
        issues.append(f"report names of the round's URL list unavailable: {exc}")
        return {}, corpus
    return dict(zip(urls, names, strict=True)), corpus


def own_guard_heartbeat(heartbeat: dict[str, Any]) -> bool:
    """Whether the per-repository guard of the heartbeat's repository wrote it.

    Only a guard run with a repository (the wrapper's timeout shim,
    stall_guard.py:501-518) passes its stack sampler's line, ``STACKS
    repo=<repo> ...`` (:291-292), on every heartbeat after its first (:426-427,
    :431-432, :459-466); every guard run without a repository (shard wrapper,
    health validation, source attribution, clone, pin, build), init, finalize
    and the CPU probe pass "" (:212, :496, :528). The same predicate as
    round_stall_monitor.own_guard_heartbeat; the census stays importable
    without the monitor's imports.
    """
    repo, stacks = heartbeat.get("repo"), heartbeat.get("stacks")
    return (
        isinstance(repo, str)
        and bool(repo)
        and isinstance(stacks, str)
        and stacks.startswith(f"STACKS repo={repo} ")
    )


def heartbeat_row(
    repos: dict[str, Any],
    heartbeat: dict[str, Any],
    sid: str,
    status_file: str,
    listing: Path,
    names: dict[str, str],
) -> None:
    """The row of the repository the shard's heartbeat names, which has started.

    Its own guard's heartbeat beside a row that is absent, unreadable, missing or
    behind (NOT_REACHED: the per-repository guard sets RUNNING before its first
    heartbeat, stall_guard.py:357-359) means it runs; the status copy is the
    stale part, and a slow repository must not go unreported. Any other
    heartbeat naming a repository without a row (the shard wrapper, a post-scan
    phase) still proves it started: its row is UNKNOWN, never NOT_STARTED.
    """
    repo = heartbeat.get("repo")
    if not isinstance(repo, str) or not repo or repo == "__bootstrap__":
        return
    listed = (
        {names[url] for url in url_lines(listing, []) if url in names}
        if listing.is_file()
        else set()
    )
    if listed and repo not in listed:
        return
    entry = repos.get(repo)
    row = entry.get("status") if entry else None
    if row not in (None, "UNKNOWN", "NOT_REACHED"):
        return
    why = {
        "absent": "repo_status.json absent",
        "unreadable": "repo_status.json unreadable",
    }.get(status_file) or (
        "repo_status.json row NOT_REACHED, older than the heartbeat"
        if row == "NOT_REACHED"
        else "repo_status.json has no row for it"
    )
    if entry is None:
        entry = repos[repo] = {
            **blank_entry(repo, sid),
            "exit_code": None,
            "state_elapsed_seconds": None,
            "scanned": False,
        }
    if own_guard_heartbeat(heartbeat) and heartbeat.get("phase") != "shard-wrapper":
        entry.update(status="RUNNING", status_note=f"{why}; running per its own guard's heartbeat")
    else:
        entry.update(
            status="UNKNOWN",
            status_note=f"{why}; the shard's heartbeat (phase {heartbeat.get('phase')}) "
            "names it, so it started",
        )


def marker_messages(
    markers: dict[str, str], directory: Path, issues: list[str]
) -> dict[str, str | None]:
    """Each terminal marker's message (a versioned envelope's "message"; legacy text as written)."""
    shared = shared_readers(issues) if markers else None
    result: dict[str, str | None] = {}
    for name, text in markers.items():
        if shared is None:
            result[name] = None
            continue
        try:
            result[name] = shared["marker_message"](text).strip()
        except ValueError as exc:
            issues.append(f"{directory / name}: {exc}")
            result[name] = None
    return result


def parse_round(
    root: Path,
    round_name: str,
    plans: dict[str, float | None],
    now: float,
    stall_monitor: Path | None = None,
    expected_shards: set[str] | None = None,
) -> dict[str, Any]:
    issues: list[str] = []
    repos: dict[str, Any] = {}
    shards: list[dict[str, Any]] = []
    names, corpus = round_report_names(root, issues)
    listed_urls: set[str] = set()
    for directory in sorted(
        root.glob("shard-S*"), key=lambda p: int(p.name.removeprefix("shard-S"))
    ):
        if not directory.is_dir():
            continue
        sid = directory.name.removeprefix("shard-")
        mixed = None
        mixed_error = None
        if (directory / MIXED_MARKER).is_file():
            shared = shared_readers(issues)
            candidate = shared["mixed_on_disk"](directory, round_name=round_name) if shared else {}
            if candidate and "marker" in candidate:
                mixed = candidate
            else:
                mixed_error = (candidate or {}).get("error", "mixed terminal decoder unavailable")
                issues.append(f"{directory / MIXED_MARKER}: {mixed_error}")
        if mixed:
            scan_files = {}
            for row in mixed["marker"]["repos"]:
                if row["outcome"] == "unavailable":
                    continue
                prefix = shared["mixed_report_prefix"](mixed, row["outcome"])
                filename = f"mg_{row['name']}.scan_log"
                path = directory / prefix / filename
                if path.is_file() and path.resolve().is_relative_to(directory.resolve()):
                    scan_files[filename] = (path, 0)
                else:
                    issues.append(f"{sid}/{row['name']}: owned mixed scan log unavailable")
        else:
            scan_files = {} if mixed_error else selected_files(directory, "mg_*.scan_log")
        for name, (path, duplicates) in scan_files.items():
            repo = name.removeprefix("mg_").removesuffix(".scan_log")
            if repo in repos:
                issues.append(f"duplicate repository across shards: {repo}; first retained")
                continue
            entry = parse_repo(path, repo, sid)
            entry["alternate_log_copies"] = duplicates
            repos[repo] = entry
        state_path = directory / "repo_status.json"
        state_raw = mixed["status"] if mixed else (
            read_json(state_path, issues) if state_path.is_file() and not mixed_error else None
        )
        status_file = (
            "present" if mixed else "absent"
            if not state_path.is_file()
            else ("present" if isinstance(state_raw, dict) else "unreadable")
        )
        state = state_raw if isinstance(state_raw, dict) else {}
        heartbeat_path = directory / "heartbeat.json"
        heartbeat = read_json(heartbeat_path, issues) if heartbeat_path.is_file() else {}
        heartbeat = heartbeat if isinstance(heartbeat, dict) else {}
        # New rounds publish a capped current log. Never replace an ended full log.
        current = directory / "current.scan_log"
        meta_path = directory / "current.scan_log.meta.json"
        meta = read_json(meta_path, issues) if meta_path.is_file() else {}
        meta = meta if isinstance(meta, dict) else {}
        current_repo = meta.get("repo")
        if not (mixed or mixed_error) and current.is_file() and current_repo not in repos:
            blob = current.read_bytes()
            offset, size = number(meta.get("offset")), number(meta.get("total_bytes"))
            started = timestamp(meta.get("started_at"))
            updated = timestamp(heartbeat.get("updated_at"))
            matched = (
                current_repo
                and offset is not None
                and size is not None
                and size - offset == len(blob)
                and hashlib.sha256(blob).hexdigest() == meta.get("sha256")
                and heartbeat.get("repo") == current_repo
                and (started is None or updated is None or started <= updated)
            )
            if not matched:
                issues.append(
                    f"{current}: live log/metadata/heartbeat mismatch or missing checksum; retry next snapshot"
                )
            else:
                entry = parse_repo(current, current_repo, sid, truncated=offset > 0)
                entry["alternate_log_copies"] = 0
                entry["current_log_offset"] = offset
                entry["log_complete"] = False
                entry["live_log_metadata"] = meta
                repos[current_repo] = entry
        logs = [p for p in directory.glob(f"shard-{sid}.log*") if ".live." not in p.name]
        wrapper = choose(logs, directory) if logs else directory / f"shard-{sid}.live.log"
        if mixed or mixed_error:
            wrapper = directory / f"shard-{sid}.log"
        wrapper_results: dict[str, dict[str, str]] = {}
        exit_codes: dict[str, str] = {}
        wrapper_phases: Counter[str] = Counter()
        if wrapper.is_file():
            for record in extract_records(wrapper):
                row = fields(record)
                repo = row.get("repo", "")
                if record.startswith("SCAN_RESULT "):
                    wrapper_results[repo] = row
                elif record.startswith("SCAN_WRAPPER_PHASE "):
                    wrapper_phases[row.get("phase", "unknown")] += n(row, "delta")
                    if "scan_exit" in row:
                        exit_codes[repo] = row["scan_exit"]
            wrapper_text = "\n".join(clean_lines(wrapper))
        else:
            wrapper_text = ""
        # Historical engines did not upload the running repo's scan log. Its
        # wrapper heartbeat carries sparse last-phase snapshots, not a full log.
        partial_phases: dict[str, dict[str, str]] = {}
        for line in wrapper_text.splitlines():
            if line.startswith("SCAN_WRAPPER_HEARTBEAT ") and "last=SCAN_PHASE " in line:
                heartbeat_fields = fields(line.split(" last=", 1)[0])
                partial_repo = heartbeat_fields.get("repo")
                if partial_repo:
                    partial_phases[partial_repo] = fields(line.split("last=", 1)[1])
        state_rows = state.get("repos", [])
        mixed_rows = {row["name"]: row for row in mixed["marker"]["repos"]} if mixed else {}
        for item in state_rows:
            repo = (
                item.get("name") or str(item.get("url", "")).removesuffix(".git").rsplit("/", 1)[-1]
            )
            if repo not in repos:
                repos[repo] = blank_entry(repo, sid)
            repos[repo].update(
                {
                    "status": item.get("status", "UNKNOWN"),
                    "exit_code": item.get("exit_code"),
                    "state_elapsed_seconds": item.get("elapsed_seconds"),
                    "scanned": item.get("scanned"),
                }
            )
            if repo in mixed_rows:
                repos[repo]["publication"] = mixed_rows[repo]
        listing = directory / "repos.txt"
        if not (mixed or mixed_error):
            heartbeat_row(repos, heartbeat, sid, status_file, listing, names)
        # A shard that never published repo_status.json (never booted, launch
        # failed, died before the guard's first upload) still has the launcher's
        # repos.txt: its repositories are rows too, never a smaller denominator.
        status_urls = {str(item.get("url")) for item in state_rows if isinstance(item, dict)}
        listed_urls.update(status_urls)
        for url in url_lines(listing, []) if listing.is_file() else []:
            listed_urls.add(url)
            listed_name = names.get(url)
            if url in status_urls or listed_name is None or listed_name in repos:
                continue
            repos[listed_name] = not_started_entry(
                listed_name,
                sid,
                url,
                "listed in the shard's repos.txt; no repo_status.json row or log",
            )
        for repo, row in wrapper_results.items():
            if repo not in repos:
                issues.append(f"{sid}/{repo}: wrapper result without repository log")
                continue
            entry = repos[repo]
            if mixed or mixed_error:
                log = Path(entry["log"]) if entry.get("log") else None
                if (
                    mixed_rows.get(repo, {}).get("outcome") not in {"published", "held"}
                    or log is None or row.get("status") != "OK"
                    or row.get("scan_log_bytes") != str(log.stat().st_size)
                    or entry["last_phase"].get("phase") != "outputs_complete"
                ):
                    issues.append(f"{sid}/{repo}: completed mixed scan timing is unconfirmed")
                    continue
            entry["result"] = row
            entry["exit_code"] = (
                entry.get("exit_code")
                if entry.get("exit_code") is not None
                else exit_codes.get(repo)
            )
            if entry.get("status") in (None, "UNKNOWN"):
                entry["status"] = row.get("status", "UNKNOWN")
        for entry in [r for r in repos.values() if r["shard"] == sid]:
            if not entry.get("log") and entry["repo"] in partial_phases:
                entry["last_phase"] = partial_phases[entry["repo"]]
                entry["partial_phase_source"] = str(wrapper)
                entry["partial_phase_warning"] = (
                    "sparse wrapper snapshot; phase totals are lower bounds; no full repository log"
                )
            entry["planned_seconds"] = plans.get(entry["repo"])
            result = entry["result"]
            entry["command_seconds"] = number(
                result.get("command_elapsed_s", result.get("elapsed"))
            )
            entry["cli_seconds"] = number(result.get("cli_duration_s"))
            entry["wrapper_postprocess_seconds"] = number(result.get("wrapper_postprocess_s"))
            entry["wrapper_overhead_seconds"] = (
                entry["command_seconds"] - entry["cli_seconds"]
                if entry["command_seconds"] is not None and entry["cli_seconds"] is not None
                else None
            )
            cli, last = entry["cli_seconds"], entry.get("last_phase", {})
            if cli is not None and number(last.get("total")) is not None:
                tail = cli - n(last, "total")
                if tail > 0.005:
                    entry["gaps"][f"{last.get('phase')} -> CLI end"] = tail
            entry["mechanisms"] = dict(Counter())
            for phase, seconds in entry["phase_seconds"].items():
                mech = mechanism(phase)
                entry["mechanisms"][mech] = entry["mechanisms"].get(mech, 0) + seconds
        if mixed:
            sha_path = directory / mixed["prefix"] / "repo_shas.json"
            sha_files = {"repo_shas.json": (sha_path, 0)} if sha_path.is_file() else {}
        else:
            sha_files = {} if mixed_error else selected_files(directory, "repo_shas.json")
        revisions = read_json(sha_files["repo_shas.json"][0], issues) if sha_files else {}
        if isinstance(revisions, dict):
            for entry in [r for r in repos.values() if r["shard"] == sid]:
                entry["source_revision"] = revisions.get(entry["repo"])
        # Sidecar is authoritative where present; do not sum the log duplicate.
        sidecars = {} if mixed or mixed_error else selected_files(directory, "scan_task_slow_census.jsonl")
        census = []
        if sidecars:
            sidecar = sidecars["scan_task_slow_census.jsonl"][0]
            for lineno, line in enumerate(sidecar.read_text(errors="replace").splitlines(), 1):
                try:
                    row = json.loads(line)
                    if not isinstance(row, dict):
                        raise ValueError("task census row is not an object")
                    census.append({**row, "shard": sid})
                except ValueError as exc:
                    issues.append(f"{sidecar}:{lineno}: {exc}")
            by_repo: dict[str, list[dict[str, Any]]] = defaultdict(list)
            for row in census:
                by_repo[str(row.get("repo", ""))].append(row)
            for repo, rows in by_repo.items():
                if repo in repos:
                    repos[repo]["slow_tasks"] = rows
        markers = {
            m: (directory / m).read_text(errors="replace").strip()
            for m in TERMINALS
            if (directory / m).is_file()
        }
        terminal = "CONFLICT" if len(markers) > 1 else next(iter(markers), None)
        if mixed_error:
            terminal = None
        health = directory / "ssa_health.txt"
        dumps = stack_dumps(wrapper) if wrapper.is_file() else []
        seen_dumps = {d["body"] for d in dumps}
        for pattern in ("*.python-stacks.txt", "*.stacks.json"):
            for path, _ in selected_files(directory, pattern).values():
                if path.name.startswith("mg_") and path.suffix == ".json":
                    continue
                for dump in stack_dumps(path):
                    if path.name.endswith(".python-stacks.txt") or dump["body"] not in seen_dumps:
                        dumps.append(dump)
                        seen_dumps.add(dump["body"])
        launches = directory / "_LAUNCH"
        launch = fields(launches.read_text()) if launches.is_file() else {}
        attempt = launch.get("attempt", "")
        started = None
        if re.match(r"\d{8}T\d{6}Z", attempt):
            started = (
                datetime.strptime(attempt[:16], "%Y%m%dT%H%M%SZ").replace(tzinfo=UTC).timestamp()
            )
        ended = timestamp(heartbeat.get("updated_at")) if terminal else None
        # Actual launch record creation/end timestamps are not logged historically.
        shard = {
            "shard": sid,
            "terminal": terminal,
            "markers": markers,
            # The reason a versioned marker carries sits in its JSON "message".
            "marker_messages": {
                **marker_messages({k: v for k, v in markers.items() if k != MIXED_MARKER}, directory, issues),
                **({MIXED_MARKER: mixed["marker"]["message"].strip() if mixed else None}
                   if MIXED_MARKER in markers else {}),
            },
            "launch": launch,
            "heartbeat": heartbeat,
            "ssa_health": health.read_text().strip() if health.is_file() else None,
            "wrapper_log": str(wrapper) if wrapper.is_file() else None,
            "wrapper_phases": dict(wrapper_phases),
            "bootstrap_seconds": None,
            "clone_seconds": None,
            "engine_build_seconds": None,
            "source_manifest_seconds": None,
            "source_ownership_seconds": None,
            "upload_seconds": None,
            "campaign_start_to_terminal_seconds": ended - started
            if ended is not None and started is not None
            else None,
            "makespan_seconds": None,
            "idle_tail_seconds": None,
            "observed_boot_phases": sorted(set(re.findall(r"_phase=([\w-]+)", wrapper_text))),
            "dumps": dumps,
            "repo_status": state_rows,
            "slow_task_census": census,
        }
        if mixed or mixed_error:
            shard["mixed_coverage"] = (
                mixed_coverage(mixed)
                if mixed else {"error": mixed_error}
            )
        shard["live"] = live_state(shard, repos, now)
        shards.append(shard)
    for url in corpus:
        corpus_name = names.get(url)
        if url in listed_urls or corpus_name is None or corpus_name in repos:
            continue
        entry = not_started_entry(
            corpus_name, None, url, "in the round's _corpus.txt; no shard folder lists it"
        )
        entry.update(
            planned_seconds=plans.get(corpus_name),
            command_seconds=None,
            cli_seconds=None,
            wrapper_postprocess_seconds=None,
            wrapper_overhead_seconds=None,
            mechanisms={},
        )
        repos[corpus_name] = entry
    # Diagnose crashes/timeouts from selected logs only, no report files.
    for entry in repos.values():
        errors = []
        if entry.get("log"):
            for lineno, line in enumerate(clean_lines(Path(entry["log"])), 1):
                if any(
                    s in line
                    for s in (
                        "Unexpected error:",
                        "Fatal Python error:",
                        "Traceback (most recent call last)",
                        "Segmentation fault",
                    )
                ):
                    errors.append({"line": lineno, "message": line.strip()})
        entry["crashes"] = errors
        entry["timeout"] = str(entry.get("exit_code")) == "124" or entry.get("status") in {
            "TIMED_OUT",
            "TIMEOUT",
        }
    if not repos and not shards:
        raise ValueError(f"unknown round or no log/state evidence in {root}")
    overdue = []
    monitor_paths = set(root.glob("*stall_monitor*.log"))
    if stall_monitor:
        monitor_paths.add(stall_monitor)
    for path in sorted(monitor_paths):
        overdue.extend(
            {"source": str(path), "line": i, "message": line.strip()}
            for i, line in enumerate(path.read_text().splitlines(), 1)
            if "OVERDUE" in line
        )
    missing_shards = sorted((expected_shards or set()) - {s["shard"] for s in shards})
    if missing_shards:
        issues.append("missing expected shard directories: " + ", ".join(missing_shards))
    return {
        "round": round_name,
        "root": str(root),
        "repos": repos,
        "shards": shards,
        "issues": issues,
        "overdue": overdue,
        "expected_shards": sorted(expected_shards) if expected_shards is not None else None,
        "missing_shards": missing_shards,
        "all_shards_terminal": bool(shards)
        and not missing_shards
        and all(s["terminal"] and s["terminal"] != "CONFLICT" for s in shards),
    }


def mixed_coverage(mixed: dict[str, Any]) -> dict[str, Any]:
    health = mixed["published_health"]
    counts = mixed["marker"]["counts"]
    return {
        **counts,
        "verified_standard_pairs": counts["published"] - len(mixed["publication_errors"]),
        "unconfirmed_publications": mixed["publication_errors"],
        "public_coverage": {
            "complete": sum(row["status"] == "healthy" for row in health.values()),
            "degraded": sum(row["status"] == "degraded" for row in health.values()),
            "degraded_all_attributed": sum(
                row["coverage_gap_attribution"] == "all_attributed" for row in health.values()
            ),
            "not_evaluated": counts["published"] - len(health),
        },
    }


def sum_known(entries: list[dict[str, Any]], key: str) -> dict[str, Any]:
    values = [r[key] for r in entries if isinstance(r.get(key), (int, float))]
    return {
        "seconds": sum(values) if values else None,
        "measured_repos": len(values),
        "missing_repos": len(entries) - len(values),
    }


def totals(data: dict[str, Any]) -> dict[str, Any]:
    entries = list(data["repos"].values())
    return {
        "repos": len(entries),
        "repos_with_log": sum(bool(r.get("log")) for r in entries),
        **{
            key: sum_known(entries, key)
            for key in (
                "command_seconds",
                "cli_seconds",
                "wrapper_overhead_seconds",
                "wrapper_postprocess_seconds",
            )
        },
        "status_counts": dict(Counter(r.get("status", "UNKNOWN") for r in entries)),
        "exit_codes": dict(Counter(str(r.get("exit_code")) for r in entries)),
        "terminal_counts": dict(
            Counter(s["terminal"] or "NO_TERMINAL_MARKER" for s in data["shards"])
        ),
        "watchdog_dumps": sum(len(s["dumps"]) for s in data["shards"]),
        "crashed_repos": [r["repo"] for r in entries if r["crashes"]],
        "timeout_repos": [r["repo"] for r in entries if r["timeout"]],
    }


def compare_rounds(current: dict[str, Any], previous: dict[str, Any] | None) -> dict[str, Any]:
    a, b = current["repos"], previous["repos"] if previous else {}
    common = sorted(r for r in a.keys() & b.keys() if a[r].get("log") and b[r].get("log"))
    complete = [
        r for r in common if a[r].get("log_complete", True) and b[r].get("log_complete", True)
    ]
    timed = [
        r
        for r in common
        if a[r].get("command_seconds") is not None and b[r].get("command_seconds") is not None
    ]
    baseline = sum(b[r]["command_seconds"] for r in timed) if previous and timed else None
    candidate = sum(a[r]["command_seconds"] for r in timed) if previous and timed else None
    gap = candidate - baseline if candidate is not None and baseline is not None else None
    # Phase numerators exclude capped/partial logs. Their percentage denominator
    # must cover exactly that same population, with a measured command in both.
    phase_gap = (
        sum(a[r]["command_seconds"] - b[r]["command_seconds"] for r in complete)
        if previous and complete and set(complete).issubset(timed)
        else None
    )
    tables = {}
    for category in ("phase_seconds", "mechanisms", "gaps"):
        names = sorted(
            {k for data in (a, b) for row in data.values() for k in row.get(category, {})}
        )
        rows = []
        for name in names:
            population = complete if previous else sorted(r for r in a if a[r].get("log"))
            pairs = [
                (
                    r,
                    a[r].get(category, {}).get(name, 0),
                    b.get(r, {}).get(category, {}).get(name, 0),
                )
                for r in population
            ]
            excess = sum(x - y for _, x, y in pairs)
            rows.append(
                {
                    "name": name,
                    "current_seconds": sum(x for _, x, _ in pairs),
                    "previous_seconds": sum(y for _, _, y in pairs) if previous else None,
                    "excess_seconds": excess if previous else None,
                    "all_current_seconds": sum(
                        r.get(category, {}).get(name, 0) for r in a.values()
                    ),
                    "all_previous_seconds": sum(
                        r.get(category, {}).get(name, 0) for r in b.values()
                    )
                    if previous
                    else None,
                    "current_marker_repos": sum(name in r.get(category, {}) for r in a.values()),
                    "previous_marker_repos": sum(name in r.get(category, {}) for r in b.values())
                    if previous
                    else None,
                    "grew_2x_and_60s_repos": sum(x >= 2 * y and x - y >= 60 for _, x, y in pairs)
                    if previous
                    else None,
                    "share_common_wall_gap_pct": 100 * excess / phase_gap if phase_gap else None,
                    "owner": owner(name) if category == "mechanisms" else None,
                    "top10": [
                        {
                            "repo": r,
                            "current_seconds": x,
                            "previous_seconds": y if previous else None,
                            "excess_seconds": x - y if previous else None,
                        }
                        for r, x, y in sorted(pairs, key=lambda v: v[1] - v[2], reverse=True)[:10]
                        if x or y
                    ],
                }
            )
        tables[category] = sorted(
            rows,
            key=lambda r: r["excess_seconds"] if previous else r["current_seconds"],
            reverse=True,
        )
    phase_current = sum(r["current_seconds"] for r in tables["phase_seconds"])
    phase_previous = sum(r["previous_seconds"] or 0 for r in tables["phase_seconds"])
    return {
        "comparison_available": previous is not None,
        "common_log_repos": common,
        "common_complete_log_repos": complete,
        "partial_common_log_repos": sorted(set(common) - set(complete)),
        "same_source_revision_repos": [
            r
            for r in common
            if a[r].get("source_revision")
            and a[r]["source_revision"] == b[r].get("source_revision")
        ],
        "different_source_revision_repos": [
            r
            for r in common
            if a[r].get("source_revision")
            and b[r].get("source_revision")
            and a[r]["source_revision"] != b[r]["source_revision"]
        ],
        "unknown_source_revision_repos": [
            r for r in common if not a[r].get("source_revision") or not b[r].get("source_revision")
        ],
        "common_timed_repos": timed,
        "current_command_seconds": candidate,
        "previous_command_seconds": baseline,
        "wall_gap_seconds": gap,
        "phase_population_wall_gap_seconds": phase_gap,
        "phase_current_seconds": phase_current,
        "phase_previous_seconds": phase_previous if previous else None,
        "phase_excess_seconds": phase_current - phase_previous if previous else None,
        "unmarked_current_seconds": sum(r["current_seconds"] for r in tables["gaps"]),
        "unmarked_previous_seconds": sum(r["previous_seconds"] or 0 for r in tables["gaps"])
        if previous
        else None,
        "current_only_log_repos": sorted(r for r in a if a[r].get("log") and r not in common),
        "previous_only_log_repos": sorted(r for r in b if b[r].get("log") and r not in common),
        **tables,
    }


def ownership_breakdown(
    current: dict[str, Any], previous: dict[str, Any] | None, comparison: dict[str, Any]
) -> list[dict[str, Any]]:
    """Routing evidence in separate units; these rows never add to phase wall time.

    Slow rows are thresholded. A difference of observed language bounds is not
    a lower bound on the actual language regression, nor recogniser-only time.
    """
    a, b = current["repos"], previous["repos"] if previous else {}
    population = comparison["common_log_repos"] if previous else sorted(a)
    result = []
    for category, metric, basis, evidence in (
        (
            "worker_engine",
            "workers",
            "cumulative task seconds (overlaps wall time)",
            "workers.csv; JSON repos[].workers.duration_ms",
        ),
        (
            "classification_language",
            "languages",
            "observed classification bounds (difference is not a growth lower bound)",
            "languages.csv; slow_rows.csv; JSON repos[].classification.languages",
        ),
    ):

        def values(entry: dict[str, Any]) -> dict[str, Any]:
            if metric == "workers":
                return entry.get("workers", {})
            return entry.get("classification", {}).get("languages", {})

        names = sorted(
            {name for data in (a, b) for r in population for name in values(data.get(r, {}))}
        )
        for name in names:

            def seconds(entry: dict[str, Any]) -> float | None:
                observed = values(entry)
                if metric == "workers":
                    value = number(observed.get(name, {}).get("duration_ms"))
                    return value / 1000 if value is not None else None
                if "languages" not in entry.get("classification", {}):
                    return None
                # Absent language means no observed rows, never a zero true cost.
                return number(observed.get(name, {}).get("seconds", 0))

            pairs = [(r, seconds(a[r]), seconds(b[r]) if previous else None) for r in population]
            cur = [x for _, x, _ in pairs if x is not None]
            prev = [y for _, _, y in pairs if y is not None]
            cs, ps = sum(cur) if cur else None, sum(prev) if prev else None
            result.append(
                {
                    "name": f"{category}:{name}",
                    "category": category,
                    "basis": basis,
                    "scope": "common log repositories" if previous else "all current repositories",
                    "population_repos": len(population),
                    "current_measured_repos": len(cur),
                    "previous_measured_repos": len(prev) if previous else None,
                    "current_missing_repos": len(population) - len(cur),
                    "previous_missing_repos": len(population) - len(prev) if previous else None,
                    "current_seconds": cs,
                    "previous_seconds": ps,
                    "excess_seconds": cs - ps if cs is not None and ps is not None else None,
                    "owner": owner(f"{category}:{name}"),
                    "evidence": evidence,
                    "top10": [
                        {"repo": r, "current_seconds": x, "previous_seconds": y}
                        for r, x, y in sorted(
                            pairs, key=lambda v: (v[1] or 0) - (v[2] or 0), reverse=True
                        )[:10]
                        if x or y
                    ],
                }
            )
    return result


def tabulate(data: dict[str, Any]) -> dict[str, list[dict[str, Any]]]:
    lang: dict[str, Counter[str]] = defaultdict(Counter)
    rules: dict[tuple[str, str], Counter[str]] = defaultdict(Counter)
    workers: dict[str, Counter[str]] = defaultdict(Counter)
    prescans: dict[str, Counter[str]] = defaultdict(Counter)
    for repo in data["repos"].values():
        for name, values in repo.get("classification", {}).get("languages", {}).items():
            lang[name].update(values)
        for row in repo["slow_rows"]:
            key = row.get("rule", "unknown"), row["language"]
            rules[key]["seconds"] += n(row, "elapsed_ms") / 1000
            rules[key]["rows"] += 1
        for name, values in repo["workers"].items():
            for key in (
                "tasks",
                "duration_ms",
                "queue_wait_ms",
                "execution_wall_ms",
                "sg_invocations",
            ):
                if number(values.get(key)) is not None:
                    workers[name][key] += n(values, key)
                    workers[name][key + "_measured_repos"] += 1
        for name, seconds in repo["prescans"].items():
            prescans[name]["analysis_seconds"] += seconds
            prescans[name]["measured_repos"] += 1
        for unit in repo["prescan_units"]:
            name = unit.get("engine", "unknown")
            prescans[name]["units"] += 1
            for key, value in unit.items():
                if key.endswith("_ms") and number(value) is not None:
                    prescans[name][key] += n(unit, key)
    return {
        "languages": [
            {
                "language": name,
                **values,
                "seconds_per_observed_row": values["seconds"] / values["rows"]
                if values["rows"]
                else None,
                "coverage": "unattributed remainder"
                if name == "unknown"
                else "observed rows only; lower bound",
            }
            for name, values in sorted(lang.items())
        ],
        "rules": [
            {"rule": key[0], "language": key[1], **values}
            for key, values in sorted(rules.items(), key=lambda v: v[1]["seconds"], reverse=True)
        ],
        "workers": [{"engine": name, **values} for name, values in sorted(workers.items())],
        "prescans": [{"language": name, **values} for name, values in sorted(prescans.items())],
    }


def csv_file(path: Path, rows: list[dict[str, Any]]) -> None:
    keys = list(dict.fromkeys(key for row in rows for key in row)) or ["status"]
    with path.open("w", newline="", encoding="utf-8") as stream:
        writer = csv.DictWriter(stream, fieldnames=keys)
        writer.writeheader()
        for row in rows:
            writer.writerow(
                {
                    k: json.dumps(v, sort_keys=True) if isinstance(v, (dict, list)) else v
                    for k, v in row.items()
                }
            )


def fmt(value: Any) -> str:
    return (
        "unknown"
        if value is None
        else (
            f"{value:,.2f}"
            if isinstance(value, (int, float))
            else str(value).replace("|", "\\|").replace("\n", " ")
        )
    )


def scaled(value: Any, divisor: float) -> float | None:
    return value / divisor if value is not None else None


def measurement(data: dict[str, Any], key: str, divisor: float = 3600) -> str:
    row = data["totals"][key]
    return f"{fmt(scaled(row['seconds'], divisor))} ({row['measured_repos']} measured, {row['missing_repos']} missing)"


def table(headers: list[str], rows: list[list[Any]]) -> list[str]:
    return [
        "| " + " | ".join(headers) + " |",
        "|" + "---|" * len(headers),
        *("| " + " | ".join(fmt(v) for v in row) + " |" for row in rows),
    ]


def write_report(
    current: dict[str, Any], previous: dict[str, Any] | None, output: Path, live: bool
) -> dict[str, Any]:
    output.mkdir(parents=True, exist_ok=True)
    comparison = compare_rounds(current, previous)
    current["totals"] = totals(current)
    current["tables"] = tabulate(current)
    if previous:
        previous["totals"] = totals(previous)
        previous["tables"] = tabulate(previous)
    breakdown = ownership_breakdown(current, previous, comparison)
    wall_ownership = [
        {
            **r,
            "basis": "exclusive phase wall seconds",
            "evidence": "mechanisms.csv; phase_repositories.csv",
        }
        for r in comparison["mechanisms"]
        if n(r, "excess_seconds") >= 3600
    ]
    ownership = wall_ownership + [r for r in breakdown if n(r, "excess_seconds") >= 3600]
    unowned = [
        f"{r['name']}: {r['excess_seconds'] / 3600:.3f} h difference; {r['basis']}; {r['owner']}; evidence: {r['evidence']} (top: {', '.join(t['repo'] for t in r['top10'][:3])})."
        for r in ownership
        if r["owner"].startswith("UNOWNED")
    ]
    if (
        n(comparison, "unmarked_current_seconds") - n(comparison, "unmarked_previous_seconds")
        >= 3600
    ):
        unowned.append(
            "Unmarked time: >=1 h excess; UNOWNED until the gaps.csv phase-pair evidence identifies its mechanism."
        )
    unowned_unknown = []
    if any(not r.get("log") and r.get("last_phase") for r in current["repos"].values()):
        unowned_unknown.append(
            "Incomplete repository time beyond the last uploaded phase: UNOWNED (amount and mechanism unknown); evidence: JSON repos[].partial_phase_source / heartbeat state. Do not infer zero or assign it from a nearby phase name."
        )
    unowned_unknown.append(
        "Per-language classification remainder: UNOWNED (mixed-language sampled intervals do not identify the recogniser); evidence: languages.csv unknown bucket. PERF-GO owns shared dispatch, but this does not assign every language recogniser."
    )
    report = {
        "schema_version": "metricguard.round_census.v1",
        "mode": "live" if live else "final",
        "current": current,
        "previous": previous,
        "comparison": comparison,
        "ownership_over_1h": ownership,
        "ownership_breakdown": breakdown,
        "unowned": unowned,
        "unowned_unknown": unowned_unknown,
        "limitations": [
            "Logs-only operational evidence; no report acceptance or verdict claims.",
            "Missing phase names contribute zero only to observed-marker sums; missing logs/durations are excluded and counted.",
            "Language figures cover slow rows and single-row progress intervals only. Multi-row intervals remain unknown.",
            "Bootstrap/clone/build/manifest/ownership/upload durations and shard idle tails lack historical clock boundaries; null.",
            "Cumulative worker task and queue time overlap wall time; never add them to phase wall time.",
            "Unfinished repository phase totals are lower bounds; terminated shards lack terminal markers.",
        ],
    }
    accounting = []
    for scope in ("all available", "common complete logs"):
        for label, data in [("current", current)] + ([("previous", previous)] if previous else []):
            entries = [
                r
                for name, r in data["repos"].items()
                if scope == "all available" or name in comparison["common_complete_log_repos"]
            ]
            cli = sum_known(entries, "cli_seconds")
            command = sum_known(entries, "command_seconds")
            phase_s = sum(sum(r["phase_seconds"].values()) for r in entries)
            accounting.append(
                {
                    "scope": scope,
                    "round": data["round"],
                    "command_seconds": command,
                    "cli_seconds": cli,
                    "phase_seconds": phase_s,
                    "unmarked_seconds": sum(sum(r["gaps"].values()) for r in entries),
                    "command_minus_cli_seconds": command["seconds"] - cli["seconds"]
                    if command["seconds"] is not None and cli["seconds"] is not None
                    else None,
                    "cli_minus_phase_seconds": cli["seconds"] - phase_s
                    if cli["seconds"] is not None
                    else None,
                }
            )
    report["accounting"] = accounting
    prefix = current["round"].upper().replace("-", "_") + "_CENSUS"
    csv_file(
        output / f"{prefix}.csv",
        [
            {**r, "category": "phase_wall", "basis": "exclusive phase wall seconds"}
            for r in comparison["phase_seconds"]
        ]
        + breakdown,
    )
    csv_file(output / "ownership.csv", wall_ownership + breakdown)
    rounds = [("current", current)] + ([("previous", previous)] if previous else [])
    (
        repo_rows,
        phase_rows,
        language_rows,
        worker_rows,
        prescan_rows,
        rule_rows,
        slow_rows,
        task_rows,
        shard_rows,
        dump_rows,
        failure_rows,
    ) = ([] for _ in range(11))
    for label, data in rounds:
        for entry in data["repos"].values():
            repo_rows.append(
                {
                    "round": data["round"],
                    **{
                        k: v
                        for k, v in entry.items()
                        if k
                        in (
                            "repo",
                            "shard",
                            "log",
                            "status",
                            "exit_code",
                            "command_seconds",
                            "cli_seconds",
                            "wrapper_overhead_seconds",
                            "wrapper_postprocess_seconds",
                            "planned_seconds",
                            "state_elapsed_seconds",
                            "source_revision",
                            "alternate_log_copies",
                            "timeout",
                        )
                    },
                }
            )
            for phase, seconds in entry["phase_seconds"].items():
                phase_rows.append(
                    {
                        "round": data["round"],
                        "repo": entry["repo"],
                        "phase": phase,
                        "seconds": seconds,
                        "records": entry["phase_counts"][phase],
                        "log": entry["log"],
                    }
                )
            slow_rows.extend({"round": data["round"], **r} for r in entry["slow_rows"])
            task_rows.extend({"round": data["round"], **r} for r in entry["slow_tasks"])
            if (
                entry["crashes"]
                or entry["timeout"]
                or str(entry.get("exit_code")) not in {"0", "1", "4", "None"}
            ):
                failure_rows.append(
                    {
                        "round": data["round"],
                        "repo": entry["repo"],
                        "exit_code": entry.get("exit_code"),
                        "status": entry.get("status"),
                        "timeout": entry["timeout"],
                        "crashes": entry["crashes"],
                        "log": entry["log"],
                    }
                )
        for name, target in (
            ("languages", language_rows),
            ("workers", worker_rows),
            ("prescans", prescan_rows),
            ("rules", rule_rows),
        ):
            target.extend({"round": data["round"], **r} for r in data["tables"][name])
        for shard in data["shards"]:
            scan_measurement = sum_known(
                [r for r in data["repos"].values() if r["shard"] == shard["shard"]],
                "command_seconds",
            )
            shard_rows.append(
                {
                    "round": data["round"],
                    **{
                        k: v
                        for k, v in shard.items()
                        if k not in ("dumps", "repo_status", "slow_task_census", "live")
                    },
                    "scan_command_seconds": scan_measurement["seconds"],
                    "scan_command_measured_repos": scan_measurement["measured_repos"],
                    "scan_command_missing_repos": scan_measurement["missing_repos"],
                    "live": shard["live"],
                }
            )
            dump_rows.extend(
                {"round": data["round"], "shard": shard["shard"], "dump": i, **d}
                for i, d in enumerate(shard["dumps"], 1)
            )
    for name, rows in {
        "repositories": repo_rows,
        "phase_repositories": phase_rows,
        "phases": comparison["phase_seconds"],
        "mechanisms": comparison["mechanisms"],
        "gaps": comparison["gaps"],
        "languages": language_rows,
        "workers": worker_rows,
        "prescans": prescan_rows,
        "rules": rule_rows,
        "slow_rows": slow_rows,
        "slow_tasks": task_rows,
        "shards": shard_rows,
        "stack_dumps": dump_rows,
        "failures": failure_rows,
        "overdue": [{"round": d["round"], **r} for _, d in rounds for r in d["overdue"]],
        "accounting": accounting,
    }.items():
        csv_file(output / f"{name}.csv", rows)
    weights = []
    for r in current["repos"].values():
        planned, actual = r.get("planned_seconds"), r.get("command_seconds")
        live_elapsed = next(
            (
                s["live"]["elapsed_seconds"]
                for s in current["shards"]
                if s["shard"] == r["shard"] and s["live"]["repo"] == r["repo"]
            ),
            None,
        )
        weights.append(
            {
                "repo": r["repo"],
                "planned_seconds": planned,
                "actual_seconds": actual,
                "excess_seconds": actual - planned if actual is not None and planned else None,
                "ratio": actual / planned if actual is not None and planned else None,
                "observed_elapsed_lower_bound_seconds": live_elapsed if actual is None else None,
                "status": r.get("status"),
                "log": r.get("log"),
            }
        )
    weights.sort(
        key=lambda r: r["excess_seconds"] if r["excess_seconds"] is not None else float("-inf"),
        reverse=True,
    )
    csv_file(output / "weights.csv", weights)
    report["weights"] = weights
    (output / f"{prefix}.json").write_text(json.dumps(report, indent=2, sort_keys=True) + "\n")
    lines = [
        f"# {current['round']} full log census",
        "",
        f"Mode: {'LIVE' if live else 'FINAL'}; all observed shards terminal: {current['all_shards_terminal']}. One log per repository: root, then in-progress, then failed; newest within a tier.",
        *(
            line
            for _, d in rounds
            if degraded_note(d)
            for line in (
                "",
                f"**Degraded census ({d['round']}): {degraded_note(d)}.** Its repository count "
                "is smaller by the repositories that never started.",
            )
        ),
        "",
        "Missing data is **unknown**. These are operational logs, not canonical acceptance. Every repository and raw phase is in JSON/CSV; top ten repositories for every phase are in phases.csv/JSON.",
        "",
        "## Corpus accounting",
        "",
    ]
    lines += table(
        [
            "Round",
            "Log repos / inventory",
            "command h (N)",
            "CLI h (N)",
            "wrapper overhead h",
            "postprocess h",
            "terminal markers",
        ],
        [
            [
                d["round"],
                f"{d['totals']['repos_with_log']} / {d['totals']['repos']}",
                measurement(d, "command_seconds"),
                measurement(d, "cli_seconds"),
                scaled(d["totals"]["wrapper_overhead_seconds"]["seconds"], 3600),
                scaled(d["totals"]["wrapper_postprocess_seconds"]["seconds"], 3600),
                json.dumps(d["totals"]["terminal_counts"]),
            ]
            for _, d in rounds
        ],
    )
    lines += [
        "",
        f"Common logs: {len(comparison['common_log_repos'])}; common measured command durations: {len(comparison['common_timed_repos'])}: {fmt(scaled(comparison['current_command_seconds'], 3600))} h vs {fmt(scaled(comparison['previous_command_seconds'], 3600))} h, excess {fmt(scaled(comparison['wall_gap_seconds'], 3600))} h. Comparison unavailable when --compare is omitted. Union and missing repositories: repositories.csv and JSON.",
        f"Common source revisions: {len(comparison['same_source_revision_repos'])} equal, {len(comparison['different_source_revision_repos'])} different, {len(comparison['unknown_source_revision_repos'])} unknown. Timings compare repository names; differing source versions are not an engine-only causal comparison.",
    ]
    headline = (
        current["round"] == "round1058"
        and previous is not None
        and previous["round"].startswith("round1057")
    )
    if headline:
        lines += [
            "",
            f"The earlier 54.251 h / 14.721 h headline uses only 348 repositories marked SCANNED in the supplied timing TSV. This full-log census includes exited, crashed, timed-out and partial logs too. Phase shares below divide by the command gap of the same {len(comparison['common_complete_log_repos'])}-repository common complete-log population ({fmt(scaled(comparison['phase_population_wall_gap_seconds'], 3600))} h), never the earlier 348-repository headline.",
        ]
    lines += [
        "",
        "## Phase attribution (every raw SCAN_PHASE name)",
        "",
        "Comparison columns use only common complete log repositories; all-current/all-previous totals and marker coverage are in phases.csv. Without --compare the current column covers all logs and comparison cells are unknown. Deltas are exclusive marker-to-marker slices, not named-operation elapsed_ms. worker_progress and signal_classification_progress reset the timer; only _scan_phase_progress observations leave it running. Interval unions prevent fake gaps or double counting.",
        "",
    ]
    lines += table(
        [
            "Phase",
            "current s",
            "previous s",
            "excess s",
            "≥2x,+60s repos",
            "% common gap",
            "top repository",
        ],
        [
            [
                r["name"],
                r["current_seconds"],
                r["previous_seconds"],
                r["excess_seconds"],
                r["grew_2x_and_60s_repos"],
                r["share_common_wall_gap_pct"],
                r["top10"][0]["repo"] if r["top10"] else "",
            ]
            for r in comparison["phase_seconds"]
        ],
    )
    lines += [
        "",
        "## Unmarked time",
        "",
        "Positive (next.total - prior.total - next.delta), tolerance 5 ms, plus CLI duration minus last total. Every pair is in gaps.csv; clock reversals are listed as anomalies, never charged as negative gaps.",
        "",
    ]
    lines += table(
        ["Pair (top 8)", "current s", "previous s", "excess s"],
        [
            [r["name"], r["current_seconds"], r["previous_seconds"], r["excess_seconds"]]
            for r in comparison["gaps"][:8]
        ],
    )
    lines += [
        "",
        f"UNMARKED TOTAL: current {comparison['unmarked_current_seconds']:.3f} s; previous {fmt(comparison['unmarked_previous_seconds'])} s. Observed phase delta sum: current {comparison['phase_current_seconds'] / 3600:.3f} h; previous {fmt(scaled(comparison['phase_previous_seconds'], 3600))} h. Gaps inside an incomplete or absent log remain unknown.",
        "accounting.csv reconciles command, CLI, marker-delta and unmarked time on both populations. Millisecond rounding can leave a small signed CLI-minus-phase residual; it is not assigned to a mechanism.",
    ]
    lines += [
        "",
        "## Ownership: mechanisms and sub-shares with at least one hour difference",
        "",
        "Separate measurement bases below overlap: never sum phase wall time, worker task time and classification bounds. Every sub-share and measured/missing count is in ownership.csv. Language routing names the responsible lane, not a measured recogniser-only cost; shared dispatch also contributes. Unknown splits stay UNOWNED.",
        "",
    ]
    lines += table(
        ["Mechanism / sub-share", "current h", "previous h", "difference h", "basis", "owner"],
        [
            [
                r["name"],
                scaled(r["current_seconds"], 3600),
                scaled(r["previous_seconds"], 3600),
                r["excess_seconds"] / 3600,
                r["basis"],
                r["owner"],
            ]
            for r in ownership
        ],
    )
    lines += [
        "",
        "Unowned list (verbatim):",
        "",
        *(
            unowned
            or [
                "None at the measured ≥1 h wall/task/observed-bound difference threshold; unattributed and missing telemetry remains unknown."
            ]
        ),
        "",
        *unowned_unknown,
        "",
        "## Classification by language",
        "",
        "Exact per-language full-population totals are **cannot_evaluate** from thresholded slow-row logs and sampled progress alone. Below are observed rows and time lower bounds; the unknown bucket preserves the remainder. Seconds/row is for the observed subset, not the corpus mean. rules.csv lists every observed rule; slow_rows.csv has every row and requested cost/counter fields. tier2_iters and fp_cache_misses are cumulative counters, not row-local costs.",
        "",
    ]
    lines += table(
        ["Round", "Language", "observed rows", "seconds", "s / observed row"],
        [
            [label, r["language"], r["rows"], r["seconds"], r["seconds_per_observed_row"]]
            for label, d in rounds
            for r in d["tables"]["languages"]
        ],
    )
    lines += [
        "",
        "Top observed rule and slowest row for each current language (every row and the baseline are in CSV):",
        "",
    ]
    language_top = []
    for lang in sorted({r["language"] for r in current["tables"]["rules"]}):
        rule = next(r for r in current["tables"]["rules"] if r["language"] == lang)
        row = max(
            (r for r in slow_rows if r["round"] == current["round"] and r["language"] == lang),
            key=lambda r: n(r, "elapsed_ms"),
        )
        language_top.append(
            [
                lang,
                rule["rule"],
                rule["seconds"],
                f"{row['repo']}:{row.get('file')}:{row.get('line')}",
                row.get("rule"),
                row.get("classify_ms"),
                row.get("per_label_ms"),
                row.get("tier2_iters"),
                row.get("fp_cache_misses"),
            ]
        )
    lines += table(
        [
            "Language",
            "top rule",
            "rule s",
            "slow row",
            "row rule",
            "classify ms",
            "per-label ms",
            "tier2 iters",
            "FP misses",
        ],
        language_top,
    )
    lines += [
        "",
        "## Worker pool and prescans",
        "",
        "Task seconds and queue seconds are cumulative across workers and overlap. Zero-task engines are recorded only when their summary exists. Prescan analysis seconds overlap across languages. Full measured-coverage counts and unit splits: workers.csv / prescans.csv.",
        "",
    ]
    lines += table(
        ["Round", "Engine", "tasks", "task s", "queue s", "execution s", "sg_invocations"],
        [
            [
                label,
                r["engine"],
                r.get("tasks"),
                scaled(r.get("duration_ms"), 1000),
                scaled(r.get("queue_wait_ms"), 1000),
                scaled(r.get("execution_wall_ms"), 1000),
                r.get("sg_invocations"),
            ]
            for label, d in rounds
            for r in d["tables"]["workers"]
        ],
    )
    lines += [""] + table(
        ["Round", "Prescan language", "analysis s", "repos", "units"],
        [
            [
                label,
                r["language"],
                r.get("analysis_seconds"),
                r.get("measured_repos"),
                r.get("units"),
            ]
            for label, d in rounds
            for r in d["tables"]["prescans"]
        ],
    )
    lines += [
        "",
        "## Shards, failures and live state",
        "",
        "Per-shard bootstrap/clone/build/source-manifest/ownership/upload/makespan/idle-tail seconds are unknown: historical phase labels have no clock boundaries. shards.csv retains those explicit null columns, heartbeat state and source logs. Campaign-start-to-terminal (when present) includes staggered launch and is not a measured instance makespan. SSA health and every _FAILED reason are preserved verbatim in JSON/shards.csv.",
        f"Expected shard coverage: {len(current['expected_shards']) if current['expected_shards'] is not None else 'unknown (no plan)'}; missing expected directories: {', '.join(current['missing_shards']) or 'none observed'}.",
        "",
    ]
    # Keep <=400 lines: combine both rounds' shard state in a single row per shard.
    by_sid = {s["shard"]: s for s in previous["shards"]} if previous else {}
    lines += table(
        [
            "Shard",
            "current marker",
            "command s",
            "previous marker",
            "previous command s",
            "watchdog dumps current/prev",
        ],
        [
            [
                s["shard"],
                s["terminal"] or "NO TERMINAL",
                sum_known(
                    [r for r in current["repos"].values() if r["shard"] == s["shard"]],
                    "command_seconds",
                )["seconds"],
                by_sid.get(s["shard"], {}).get("terminal"),
                sum_known(
                    [
                        r
                        for r in (previous or {}).get("repos", {}).values()
                        if r["shard"] == s["shard"]
                    ],
                    "command_seconds",
                )["seconds"],
                f"{len(s['dumps'])}/{len(by_sid.get(s['shard'], {}).get('dumps', []))}",
            ]
            for s in current["shards"]
        ],
    )
    lines += [
        "",
        *[
            f"{d['round']}: exit codes {json.dumps(d['totals']['exit_codes'])}; crashes {', '.join(d['totals']['crashed_repos']) or 'none observed'}; timeouts {', '.join(d['totals']['timeout_repos']) or 'none observed'}; unique watchdog/stack dumps {d['totals']['watchdog_dumps']}; OVERDUE lines {len(d['overdue'])}."
            for _, d in rounds
        ],
        "",
        "Every crash message and source line: failures.csv. Every dump and innermost MetricGuard frame per thread: stack_dumps.csv (replayed cumulative watchdog blocks deduplicated). Every OVERDUE line: overdue.csv.",
        "",
        "## Weights versus actual: 30 worst under-predictions",
        "",
    ]
    lines += table(
        ["Repository", "planned s", "actual command s", "excess s", "ratio"],
        [
            [r["repo"], r["planned_seconds"], r["actual_seconds"], r["excess_seconds"], r["ratio"]]
            for r in [r for r in weights if r["excess_seconds"] is not None][:30]
        ],
    )
    if live:
        lines += [
            "",
            "## Live verdicts",
            "",
            "STUCK: heartbeat STALLED or progress age >600 s, including heartbeat staleness. SLOW: a repository whose repo_status.json row says RUNNING has run >2×planned; a shard phase between or after repositories (shard-wrapper, health-validation, ...) shows its own elapsed time and is never SLOW. OK: within both bounds. UNKNOWN: progress age absent. Terminal markers override live verdict; otherwise heartbeat DONE/FAILED/UPLOAD_FAILED/SPOT_INTERRUPTED is displayed explicitly, with marker absence unconfirmed. ETA uses the latest two classification counters and is conditional on the recent rate.",
            "",
        ]
        lines += table(
            [
                "Shard",
                "repo",
                "phase",
                "elapsed / plan s",
                "age s",
                "verdict",
                "rows/s",
                "ETA s",
                "latest stack frames",
            ],
            [
                [
                    s["shard"],
                    live_repo_cell(s["live"]),
                    s["live"]["phase"],
                    f"{fmt(s['live']['elapsed_seconds'])} / {fmt(s['live']['planned_seconds'])}"
                    if s["live"].get("repo_running", True)
                    else f"phase {fmt(s['live'].get('phase_elapsed_seconds'))} / -",
                    s["live"]["progress_age_seconds"],
                    s["live"]["verdict"],
                    s["live"]["classification_rows_per_second"],
                    s["live"]["classification_eta_seconds"],
                    "; ".join((s["live"]["latest_stack"] or {}).get("innermost_frames", []))
                    or "unknown",
                ]
                for s in current["shards"]
            ],
        )
    lines += [
        "",
        "## Evidence limitations",
        "",
        *[f"- {item}" for item in report["limitations"]],
        f"- Parse/coverage issues: {len(current['issues'])} current, {len(previous['issues']) if previous else 0} previous; exact list in JSON.",
    ]
    (output / f"{prefix}.md").write_text("\n".join(lines) + "\n")
    return report


def live_repo_cell(live: dict[str, Any]) -> str:
    """The live table's repository cell: the repository, and what its row means."""
    note = live.get("repo_note")
    repo = live.get("repo") or "-"
    return f"{repo} ({note})" if note else str(live.get("repo") or "")


def degraded_note(data: dict[str, Any]) -> str | None:
    """The shared-readers note of a parsed round, if its census is degraded."""
    return next((i for i in data["issues"] if i.startswith("shared readers unavailable")), None)


def valid_round(value: str) -> str:
    if not re.fullmatch(r"[A-Za-z0-9._-]+", value) or value == "." or ".." in value:
        raise argparse.ArgumentTypeError("round must be a round identifier, not a path")
    return "round" + value if value[0].isdigit() else value


class SyncError(Exception):
    """AWS failed; no report may be built from a stale partial cache."""


def sync_round(round_name: str) -> Path:
    cache = Path.home() / ".metricguard" / "census" / round_name
    cache.mkdir(parents=True, exist_ok=True)
    command = [
        "aws",
        "s3",
        "sync",
        f"s3://{BUCKET}/{round_name}/",
        str(cache),
        "--only-show-errors",
        "--exclude",
        "*",
    ]
    for pattern in INCLUDES:
        command += ["--include", pattern]
    # AWS matches paths relative to the round root. In fnmatch, '*' spans '/',
    # so '*/name' covers shard roots AND nested attempt-*/reports/name objects.
    # Only specific telemetry JSON names are allowed; never scan reports.
    # Every report, public or developer, is named ``mg_<repo>...json``: the
    # first pattern excludes them under any shard or attempt directory and the
    # second at the round root.  Reports are selected by that name prefix, never
    # by a developer-report suffix (scripts/ci/lint_dev_report_suffix.py, R7-106).
    command += [
        "--exclude",
        "*/mg_*.json",
        "--exclude",
        "mg_*.json",
        "--exclude",
        "*_executive.md",
    ]
    try:
        result = subprocess.run(command, check=False, capture_output=True, text=True, timeout=600)
    except (OSError, subprocess.TimeoutExpired) as exc:
        raise SyncError(str(exc)) from exc
    if result.returncode:
        raise SyncError(result.stderr.strip() or f"aws sync exited {result.returncode}")
    return cache


def resolve_local(value: str) -> Path | None:
    path = Path(value).expanduser()
    if path.is_dir():
        return path.resolve()
    value = valid_round(value)
    scans = Path(__file__).resolve().parents[2] / "Reports" / "scans"
    if (scans / value).is_dir():
        return (scans / value).resolve()
    matches = [p for p in scans.glob(value + "-*") if p.is_dir()]
    if len(matches) == 1:
        return matches[0].resolve()
    if len(matches) > 1:
        raise ValueError(f"ambiguous round {value}; pass an exact directory")
    return None


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("round", type=valid_round)
    parser.add_argument("--compare")
    parser.add_argument("--out", type=Path)
    parser.add_argument("--live", action="store_true")
    parser.add_argument("--local", type=Path, help="synced round directory; disables all AWS calls")
    parser.add_argument(
        "--plan",
        type=Path,
        help="optional launcher plan (otherwise synced plan.json / checkout weights)",
    )
    parser.add_argument("--stall-monitor", type=Path, help="optional local stall-monitor log")
    args = parser.parse_args(argv)
    try:
        root = args.local.resolve() if args.local else sync_round(args.round)
        if not root.is_dir():
            raise ValueError(f"unknown local round: {root}")
        plans = launcher_weights(Path(__file__).with_name("open_ec2_active_findings_scan.sh"))
        plan_path = args.plan or root / "plan.json"
        plans.update(load_plan(plan_path))
        expected = None
        if plan_path.is_file():
            expected = {s["shard"] for s in read_plan(plan_path)["shards"]}
        current = parse_round(root, args.round, plans, time.time(), args.stall_monitor, expected)
        previous = None
        if args.compare:
            prior = resolve_local(args.compare)
            if prior is None:
                if args.local:
                    raise ValueError("--local forbids AWS: comparison round must exist locally")
                prior = sync_round(valid_round(args.compare))
            previous = parse_round(prior, prior.name, {}, time.time())
        output = args.out or root / "census"
        write_report(current, previous, output, args.live)
        print(f"Census written: {output} ({len(current['repos'])} repositories)")
        for data in (d for d in (current, previous) if d is not None):
            note = degraded_note(data)
            if note:
                print(
                    f"DEGRADED ({data['round']}): {note}; the repository count above is "
                    "smaller by the repositories that never started"
                )
        return 0
    except SyncError as exc:
        print(f"sync failed: {exc}", file=sys.stderr)
        return 3
    except (OSError, ValueError, argparse.ArgumentTypeError) as exc:
        print(f"census: {exc}", file=sys.stderr)
        return 2


if __name__ == "__main__":
    raise SystemExit(main())
