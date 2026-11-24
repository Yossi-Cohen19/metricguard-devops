#!/usr/bin/env python3
"""Rebuild positional LPT weights for the active-findings launcher.

No scans, subprocesses or network access. See the recipe above REPO_WEIGHTS_SEC
in open_ec2_active_findings_scan.sh. Two modes:
  * cost mode (--cost-file): a weight is ceil(baseline elapsed seconds +
    forecast classification seconds); the baseline's old classification is
    retained as conservative overhead.
  * measured mode (--measured-policy): a weight is a measured scan time (a
    verification box, else an earlier full-round attempt, else round 1057
    scaled by its class's measured ratio), with the flags, the two-wave plan,
    limits and costs; rules are in the "Measured planning weights" section.
Weights are scheduling inputs, never acceptance.
"""

from __future__ import annotations

import argparse
import csv
import hashlib
import json
import math
import re
import sys
from collections import Counter
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[2]))

from scripts.audit.public_report_corpus import developer_reports


def digest(path: Path) -> str:
    return hashlib.sha256(path.read_bytes()).hexdigest()


def positive(value: object) -> float:
    if isinstance(value, bool) or not isinstance(value, (float, int)):
        raise ValueError(f"expected positive finite cost, got {value!r}")
    result = float(value)
    if not math.isfinite(result) or result <= 0:
        raise ValueError(f"expected positive finite cost, got {value!r}")
    return result


def launcher_inputs(source: str) -> tuple[list[str], list[str], int]:
    block = source.split("\nREPOS=(", 1)[1].split("\n)", 1)[0]
    urls = re.findall(r'^\s*"(https://github\.com/[^"\s]+\.git)"', block, re.M)
    if not urls or len(set(urls)) != len(urls):
        raise ValueError("launcher REPOS must be nonempty and unique")
    basenames = [url.rsplit("/", 1)[1][:-4] for url in urls]
    pinned = re.search(r'^PINNED_COLLISION_NAMES="([^"]*)"', source, re.M)
    if pinned is None:
        raise ValueError("missing PINNED_COLLISION_NAMES")
    collisions = {name for name, n in Counter(basenames).items() if n > 1}
    collisions.update(pinned[1].split())
    names = [
        f"{url.split('/')[-2]}-{name}" if name in collisions else name
        for url, name in zip(urls, basenames, strict=True)
    ]
    if len(set(names)) != len(names):
        raise ValueError("report-name collision")
    shards = re.search(r"^NUM_SHARDS=(\d+)$", source, re.M)
    if shards is None or int(shards[1]) < 1:
        raise ValueError("missing positive NUM_SHARDS")
    return urls, names, int(shards[1])


def baseline_reports(rounds: list[Path]) -> dict[str, dict]:
    """Use only terminal root logs and their colocated raw reports.

    No attempt trees, live logs, public/grouped projections or arbitrary glob
    precedence. Overlapping successful repo results are ambiguous and refused.
    The raw (developer) report is the round resolver's content-paired selection
    (scripts/audit/public_report_corpus.py), never a file-name suffix; it must
    sit beside the terminal log that names its repository.
    """
    result = {}
    for root in rounds:
        logs = sorted(root.glob("shard-S*/shard-S*.log"))
        terminal = [p for p in logs if p.name == f"{p.parent.name}.log"]
        if not terminal:
            raise ValueError(f"no root shard logs in {root}")
        paired = developer_reports(root)
        for log in terminal:
            for line_number, line in enumerate(log.read_text(errors="replace").splitlines(), 1):
                if not line.startswith("SCAN_RESULT "):
                    continue
                fields = dict(re.findall(r"(\w+)=([^ ]+)", line))
                name = fields["repo"]
                if not re.fullmatch(r"[A-Za-z0-9._-]+", name):
                    raise ValueError(f"unsafe repo name in {log}: {name!r}")
                if name in result:
                    raise ValueError(f"duplicate terminal result: {name}")
                if fields.get("status") != "OK":
                    raise ValueError(f"non-OK baseline: {name} in {log}")
                wall = re.fullmatch(r"([0-9]+)s", fields.get("elapsed", ""))
                if wall is None or int(wall[1]) < 1:
                    raise ValueError(f"missing positive elapsed: {name}")
                record = paired.get(name)
                if record is None or record["developer"] is None:
                    raise ValueError(f"no content-paired raw report for {name} (terminal log {log})")
                report = record["developer"]
                if report.parent != log.parent:
                    raise ValueError(f"raw report for {name} is not beside its terminal log {log}: {report}")
                data = json.loads(report.read_text())
                findings = data.get("findings")
                if not isinstance(findings, list) or len(findings) != int(fields["findings"]):
                    raise ValueError(f"raw report/log count mismatch: {report}")
                source = data["provenance"]["source"]
                commit = source.get("repository_commit")
                if not isinstance(commit, str) or not re.fullmatch(r"[0-9a-f]{40}", commit):
                    raise ValueError(f"missing full source commit: {report}")
                languages = Counter(row.get("language") or "unknown" for row in findings)
                result[name] = {
                    "report": str(report), "report_sha256": digest(report),
                    "log": str(log), "log_line": line_number, "source_commit": commit,
                    "baseline_wall_seconds": int(wall[1]), "rows": len(findings),
                    "languages": dict(sorted(languages.items())),
                }
    return result


def generate(source: str, costs: dict, baseline: dict, pins: dict | None = None) -> dict:
    urls, names, shards = launcher_inputs(source)
    if set(names) != set(baseline):
        raise ValueError(
            f"baseline coverage mismatch: missing={sorted(set(names) - baseline.keys())}, "
            f"extra={sorted(baseline.keys() - set(names))}"
        )
    ratio = positive(costs["ec2_to_host_ratio"])
    pooled = {
        lang: positive(sample["host_mean_seconds"])
        for lang, sample in costs["pooled_language_host_costs"].items()
        if positive(sample["sample_rows"])
    }
    repo_rates = {}
    for sample in costs.get("repo_costs", []):
        name = sample["repo"]
        if name in repo_rates:
            raise ValueError(f"duplicate repo measurement: {name}")
        classified = positive(sample["classified"])
        refusals = sample["restoration_refusals"]
        if classified + refusals != sample["rows"] or refusals < 0:
            raise ValueError(f"inconsistent sample counts: {name}")
        repo_rates[name] = {
            "host_mean_seconds": positive(sample["final"]["classification_seconds"]) / classified,
            "sample_rows": sample["rows"], "classified": sample["classified"],
            "restoration_refusals": refusals,
        }
    repo_languages = {}
    for projection in costs.get("projections", []):
        for lang, sample in projection.get("host_language_costs", {}).items():
            key = (projection["repo"], lang)
            if key in repo_languages:
                raise ValueError(f"duplicate repo-language measurement: {key}")
            positive(sample["evaluable_sample_rows"])
            repo_languages[key] = positive(sample["mean_seconds"])
    # Explicit per-(repo, language) proxies for unmeasured repos expected to be
    # at least as costly as a measured one. They are flagged upper bounds, never
    # measurements: same-repo measurements win, and proxies never feed fallback.
    proxies = {}
    for sample in costs.get("repo_language_upper_bound_proxies", []):
        key = (sample["repo"], sample["language"])
        if key in proxies:
            raise ValueError(f"duplicate upper-bound proxy: {key}")
        if not isinstance(sample.get("proxy_source"), str) or not sample["proxy_source"]:
            raise ValueError(f"upper-bound proxy lacks its measured source: {key}")
        proxies[key] = {"rate": positive(sample["host_mean_seconds"]),
                        "proxy_source": sample["proxy_source"]}
    # Highest measured mean anywhere in the supplied file, including repo
    # means: never assign an unmeasured language zero or a cheaper proxy. A cost
    # file may instead pin the fallback explicitly, with its stated basis.
    fallback_policy = "highest measured mean across pooled, repo and repo-language costs"
    explicit = costs.get("fallback_host_seconds_per_row")
    if explicit is not None:
        if not isinstance(explicit.get("basis"), str) or not explicit["basis"]:
            raise ValueError("explicit fallback requires a stated basis")
        fallback = positive(explicit["host_mean_seconds"])
        fallback_policy = "explicit cost-file fallback: " + explicit["basis"]
    else:
        fallback = max(
            [*pooled.values(), *repo_languages.values(),
             *(r["host_mean_seconds"] for r in repo_rates.values())]
        )
    rows = []
    for index, (url, name) in enumerate(zip(urls, names, strict=True)):
        base = baseline[name]
        if pins is not None and pins.get(name) != base["source_commit"]:
            raise ValueError(f"source pin mismatch: {name}")
        components = []
        for lang, count in base["languages"].items():
            if (name, lang) in repo_languages:
                rate, basis = repo_languages[name, lang], "same_repo_language_sample"
            elif name in repo_rates:
                rate, basis = repo_rates[name]["host_mean_seconds"], "same_repo_mean"
            elif (name, lang) in proxies:
                rate, basis = proxies[name, lang]["rate"], "conservative_upper_bound_proxy"
            elif lang in pooled:
                rate, basis = pooled[lang], "pooled_language_mean"
            else:
                rate, basis = fallback, "unmeasured_language_maximum_mean"
            components.append({
                "language": lang, "rows": count, "basis": basis,
                "host_seconds_per_row": rate, "ec2_seconds_per_row": rate * ratio,
                "classification_seconds": count * rate * ratio,
                "unmeasured_language": basis == "unmeasured_language_maximum_mean",
                **({"conservative_upper_bound": True,
                    "proxy_source": proxies[name, lang]["proxy_source"]}
                   if basis == "conservative_upper_bound_proxy" else {}),
            })
        estimate = sum(c["classification_seconds"] for c in components)
        rows.append({
            "index": index, "url": url, "repo": name, **base,
            "components": components, "repo_sample": repo_rates.get(name),
            "classification_seconds": estimate,
            "weight_seconds": math.ceil(base["baseline_wall_seconds"] + estimate),
        })
    loads = [0] * shards
    members: list[list[str]] = [[] for _ in loads]
    for row in sorted(rows, key=lambda row: (-row["weight_seconds"], row["index"])):
        shard = min(range(shards), key=lambda i: (loads[i], i))
        loads[shard] += row["weight_seconds"]
        members[shard].append(row["repo"])
    weights = [r["weight_seconds"] for r in rows]
    heaviest = max(weights)
    makespan = max(loads)
    # Round up to hours; add an hour for bootstrap/clones/builds plus the
    # launcher's two-minute final-upload reserve, outside scan-only weights.
    timeout = math.ceil(1.5 * heaviest / 3600) * 3600
    instance_minutes = math.ceil((max(timeout, 1.5 * makespan) + 3600 + 120) / 3600) * 60
    return {
        "formula": "ceil(round1057 SCAN_RESULT elapsed + forecast classification)",
        "ec2_to_host_ratio": ratio, "fallback_host_seconds_per_row": fallback,
        "fallback_policy": fallback_policy,
        "weight_count": len(weights), "total_rows": sum(r["rows"] for r in rows),
        "total_weight_seconds": sum(weights),
        "weights_sha256": hashlib.sha256(" ".join(map(str, weights)).encode()).hexdigest(),
        "repos": rows,
        "shards": [{"shard": i + 1, "weight_seconds": load, "repos": members[i]}
                   for i, load in enumerate(loads)],
        "makespan_seconds": makespan,
        "limits": {"MG_SCAN_TIMEOUT": timeout, "MG_INSTANCE_MAX_MINUTES": instance_minutes,
                   "repo_margin": timeout / heaviest,
                   "scan_makespan_margin": (instance_minutes * 60 - 3720) / makespan,
                   "bootstrap_clone_build_reserve_seconds": 3600,
                   "final_upload_reserve_seconds": 120},
        "limitations": costs.get("limitations", []) + [
            "Baseline includes old classification; it is not subtracted.",
            "Same-repo means extrapolate evaluable samples to every baseline row; refusals are not free.",
            "New finding counts and source-size changes are unmeasured; recompute after cost updates.",
        ],
    }


def weight_block(manifest: dict, kind: str = "forecasts") -> str:
    values = [str(row["weight_seconds"]) for row in manifest["repos"]]
    lines = ["REPO_WEIGHTS_SEC=(",
             f"  # {len(values)} positional {kind}; generated by generate_active_findings_weights.py.",
             f"  # Single-space-joined SHA256: {manifest['weights_sha256']}"]
    lines += ["  " + " ".join(values[i:i + 16]) for i in range(0, len(values), 16)]
    return "\n".join([*lines, ")"])


# ── Measured planning weights ────────────────────────────────────────────
# A second mode, selected by --measured-policy: weights from measured scan
# times instead of cost forecasts. Inputs are named files only: the round-1057
# terminal shard logs and developer reports (baseline_reports, as above), the
# shard folders of an earlier full-round attempt (attempt_results) and one or
# more verification-box TIMING.tsv files (box_results), plus the policy file
# (scripts/ec2/measured_weights_policy.json) that holds the rules and limits.
# Weight of a repository, in this order:
#   1. near_final: the newest box that completed it (status OK): its wall_s.
#   2. slower_engine_upper_bound: the attempt completed it: max(attempt
#      elapsed + the largest excess any near-final measurement showed over its
#      own attempt time, round-1057 elapsed, any lower bound). The slower
#      engine's time is not scaled down: the near-final/attempt ratio spans
#      0.07-0.87 on completed rows and exceeds 1 on short ones.
#   3. unmeasured: no completed scan on either engine: max(round-1057 elapsed
#      x the largest near-final/round-1057 ratio of its language class (all
#      classes when the class has no near-final row; never below 1), every
#      lower bound seen on either engine).
# A weight never exceeds the scan timeout, which stops the scan; a capped
# weight is flagged. Flags (each puts the repository alone in wave 1): over
# the plan limit, an incomplete near-final run, lower bounds only, at or above
# the doubt threshold without a near-final measurement, and a near-final
# measurement within the near-limit fraction of the plan limit.

MEASURED_POLICY_SCHEMA = "metricguard.measured_weights_policy.v1"
REPO_STATUS_SCHEMA = "metricguard.repo_status.v1"
# scripts/oss_scan_simple.sh: 0 clean, 1 policy-blocked, 4 degraded (a finished
# scan); 124 and 137 are its timeout; anything else is a failed scan.
COMPLETED_EXITS = frozenset({0, 1, 4})
TIMEOUT_EXITS = frozenset({124, 137})
BOX_COMPLETED = frozenset({"OK"})
BOX_LOWER_BOUND = frozenset({"OVER", "OVER_OUTER", "DEADLINE"})
BOX_FAILED = frozenset({"FAIL", "KILLED_EARLY", "NO_RESULT"})
BOX_NOT_RUN = frozenset({"NOT_RUN_DEADLINE", "CLONE_FAILED"})
# Dominant code language by round-1057 rows; configuration formats only when
# a repository has nothing else (the verification kit's lang_class rule).
LANG_CLASS = {
    "go": "go", "python": "python", "typescript": "ts", "javascript": "ts", "tsx": "ts",
    "java": "jvm", "kotlin": "jvm", "scala": "jvm", "csharp": "csharp", "c#": "csharp",
    "rust": "rust", "elixir": "elixir", "ruby": "ruby", "cpp": "cpp", "c++": "cpp", "c": "cpp",
    "php": "php",
}
CONFIG_LANGS = frozenset({"json", "yaml", "sql", "toml", "hcl", "shell", "unknown"})


def lang_class(languages: dict[str, int]) -> str:
    code = {k: v for k, v in languages.items() if str(k).lower() not in CONFIG_LANGS}
    counts: Counter[str] = Counter()
    for lang, rows in (code or languages).items():
        counts[LANG_CLASS.get(str(lang).lower(), "other")] += rows
    return min(counts.items(), key=lambda kv: (-kv[1], kv[0]))[0] if counts else "other"


def launcher_constant(source: str, name: str) -> float:
    match = re.search(rf'^{name}="?([0-9]+(?:\.[0-9]+)?)"?\s*$', source, re.M)
    if match is None:
        raise ValueError(f"launcher constant {name} not found")
    return float(match[1])


def _seconds(value: object, what: str) -> int:
    if isinstance(value, bool) or not isinstance(value, (int, float)) or not math.isfinite(value) \
            or value < 0:
        raise ValueError(f"{what}: expected nonnegative seconds, got {value!r}")
    return math.ceil(value)


def attempt_results(root: Path) -> dict[str, dict]:
    """One earlier full-round attempt, read from its shard folders.

    Each shard-S<N>/ holds repo_status.json (every repository of the shard,
    the guard's status), the terminal shard-S<N>.log when the shard finished
    (SCAN_RESULT lines, the round-1057 definition of elapsed), heartbeat.json
    and shard-S<N>.live.log (SCAN_WRAPPER_HEARTBEAT elapsed of a scan still
    running). Kinds: completed, lower_bound (running or timed out when the
    attempt ended), failed (time to a failure), not_reached.
    """
    shards = sorted(root.glob("shard-S*"), key=lambda p: int(p.name[7:]) if p.name[7:].isdigit() else -1)
    shards = [p for p in shards if p.is_dir() and re.fullmatch(r"shard-S[0-9]+", p.name)]
    if not shards:
        raise ValueError(f"no shard folders in {root}")
    result: dict[str, dict] = {}
    for shard in shards:
        status_path = shard / "repo_status.json"
        status = json.loads(status_path.read_text())
        if status.get("schema_version") != REPO_STATUS_SCHEMA or not isinstance(status.get("repos"), list):
            raise ValueError(f"unexpected repo status file: {status_path}")
        finals: dict[str, tuple[str, int, str]] = {}
        log = shard / f"{shard.name}.log"
        if log.is_file():
            for number, line in enumerate(log.read_text(errors="replace").splitlines(), 1):
                if not line.startswith("SCAN_RESULT "):
                    continue
                fields = dict(re.findall(r"(\w+)=([^ ]+)", line))
                wall = re.fullmatch(r"([0-9]+)s", fields.get("elapsed", ""))
                if wall is None or fields.get("repo") in finals:
                    raise ValueError(f"bad or duplicate SCAN_RESULT at {log}:{number}")
                finals[fields["repo"]] = (fields.get("status", ""), int(wall[1]), f"{log}:{number}")
        beats: dict[str, tuple[int, str]] = {}
        live = shard / f"{shard.name}.live.log"
        if live.is_file():
            for number, line in enumerate(live.read_text(errors="replace").splitlines(), 1):
                beat = re.match(r"SCAN_WRAPPER_HEARTBEAT repo=(\S+) elapsed=([0-9]+)s", line)
                if beat and int(beat[2]) >= beats.get(beat[1], (-1, ""))[0]:
                    beats[beat[1]] = (int(beat[2]), f"{live}:{number}")
        heartbeat = shard / "heartbeat.json"
        if heartbeat.is_file():
            body = json.loads(heartbeat.read_text())
            repo, elapsed = body.get("repo"), body.get("elapsed_seconds")
            if repo and isinstance(elapsed, (int, float)) and elapsed > 0:
                seconds = _seconds(elapsed, str(heartbeat))
                if seconds >= beats.get(repo, (-1, ""))[0]:
                    beats[repo] = (seconds, str(heartbeat))
        names = set()
        for position, record in enumerate(status["repos"]):
            name, raw = record.get("name"), record.get("status")
            if not isinstance(name, str) or not re.fullmatch(r"[A-Za-z0-9._-]+", name) or name in result:
                raise ValueError(f"unsafe or duplicate repository in {status_path}: {name!r}")
            names.add(name)
            source = f"{status_path}#repos[{position}]"
            entry = {"shard": shard.name, "raw_status": raw, "url": record.get("url"),
                     "exit_code": record.get("exit_code"), "kind": "not_reached",
                     "seconds": None, "source": source}
            if name in finals:
                final, seconds, where = finals[name]
                kind = {"OK": "completed", "TIMEOUT": "lower_bound"}.get(final, "failed")
                entry.update(kind=kind, seconds=seconds, source=where, raw_status=f"{raw}/{final}")
            elif raw in ("SCANNED", "EXITED") and record.get("elapsed_seconds") is not None:
                code = record.get("exit_code")
                kind = ("completed" if code in COMPLETED_EXITS else
                        "lower_bound" if code in TIMEOUT_EXITS else "failed")
                entry.update(kind=kind, seconds=_seconds(record["elapsed_seconds"], source))
            elif raw in ("RUNNING", "FAILED", "STARTED"):
                if name in beats:
                    entry.update(kind="lower_bound", seconds=beats[name][0], source=beats[name][1])
                else:
                    entry.update(kind="no_result")
            elif raw not in ("NOT_REACHED", "NOT_STARTED"):
                raise ValueError(f"unknown attempt status {raw!r} for {name} in {status_path}")
            result[name] = entry
        if set(finals) - names:
            raise ValueError(f"SCAN_RESULT for repositories outside {status_path}: {sorted(set(finals) - names)}")
    return result


def box_results(path: Path) -> dict[str, dict]:
    """One verification box's TIMING.tsv (order, repo, status, wall_s, ...)."""
    lines = path.read_text().splitlines()
    rows = list(csv.DictReader(lines, delimiter="\t"))
    needed = {"repo", "status", "wall_s", "wrapper_elapsed_s"}
    if not rows or not needed <= set(rows[0]):
        raise ValueError(f"box timing lacks columns {sorted(needed)}: {path}")
    result: dict[str, dict] = {}
    for number, row in enumerate(rows, 2):
        name, status = row["repo"], row["status"]
        if not re.fullmatch(r"[A-Za-z0-9._-]+", name or "") or name in result:
            raise ValueError(f"unsafe or duplicate box repository at {path}:{number}: {name!r}")
        wall = row.get("wall_s") or ""
        if wall and not re.fullmatch(r"[0-9]+", wall):
            raise ValueError(f"wall_s is not whole seconds at {path}:{number}")
        seconds = int(wall) if wall else None
        if status in BOX_COMPLETED or status in BOX_LOWER_BOUND:
            if not seconds:
                raise ValueError(f"{status} row without wall_s at {path}:{number}")
            kind = "completed" if status in BOX_COMPLETED else "lower_bound"
        elif status in BOX_FAILED:
            kind = "failed"
        elif status in BOX_NOT_RUN:
            kind, seconds = "not_run", None
        else:
            raise ValueError(f"unknown box status {status!r} at {path}:{number}")
        result[name] = {"status": status, "kind": kind, "seconds": seconds,
                        "wrapper_seconds": int(row["wrapper_elapsed_s"])
                        if re.fullmatch(r"[0-9]+", row.get("wrapper_elapsed_s") or "") else None,
                        "source": f"{path}:{number}"}
    return result


def _policy(policy: dict) -> dict:
    if policy.get("schema_version") != MEASURED_POLICY_SCHEMA:
        raise ValueError("measured policy has an unexpected schema_version")
    for key in ("plan_limit_seconds", "scan_timeout_seconds", "doubt_threshold_seconds",
                "instance_floor_minutes", "observed_spot_usd_per_hour", "instance_margin",
                "near_limit_fraction"):
        positive(policy.get(key))
    for key in ("control_shards", "timeout_kill_after_seconds"):
        if isinstance(policy.get(key), bool) or not isinstance(policy.get(key), int) or policy[key] < 0:
            raise ValueError(f"measured policy {key} must be a nonnegative integer")
    if policy["plan_limit_seconds"] > policy["scan_timeout_seconds"]:
        raise ValueError("plan limit above the scan timeout")
    for change in policy.get("later_engine_changes", []):
        if not change.get("id") or not change.get("languages") or not change.get("note"):
            raise ValueError("a later engine change needs an id, languages and a note")
    return policy


def lpt_shards(weights: list[int], shards: int, solo: list[bool] | None = None) -> list[list[int]]:
    """The launcher's LPT pack (heaviest first, index tie-break, lightest
    shard, lowest index). With solo flags, flagged repositories first take
    shards 1..F alone (heaviest first) and those shards take nothing else."""
    solo = solo or [False] * len(weights)
    members: list[list[int]] = [[] for _ in range(shards)]
    loads = [0] * shards
    order = sorted(range(len(weights)), key=lambda i: (-weights[i], i))
    alone = [i for i in order if solo[i]]
    if len(alone) >= shards:
        raise ValueError(f"{len(alone)} solo repositories need more than {shards} shards")
    for k, index in enumerate(alone):
        members[k].append(index)
        loads[k] = weights[index]
    open_shards = range(len(alone), shards)
    for index in order:
        if solo[index]:
            continue
        k = min(open_shards, key=lambda j: (loads[j], j))
        members[k].append(index)
        loads[k] += weights[index]
    return members


def _wave_limits(shards: list[dict], policy: dict, boot: int, upload: int) -> dict:
    heaviest = max(s["planned_seconds"] for s in shards)
    timeout, kill = policy["scan_timeout_seconds"], policy["timeout_kill_after_seconds"]
    margin_rule = math.ceil(policy["instance_margin"] * heaviest / 60) + boot + upload
    # OWNER-SCAN-TIMEOUT-14400-2026-11-06: one repository reaching the timeout
    # cannot outlive its instance. Worst case per shard: its lightest planned
    # repository runs to the timeout and every other one to its weight.
    timeout_rule = max(
        math.ceil((s["planned_seconds"] - min(r["weight_seconds"] for r in s["repos"])
                   + timeout + kill) / 60) + boot + upload
        for s in shards)
    minimum = max(margin_rule, timeout_rule, int(policy["instance_floor_minutes"]))
    return {"heaviest_shard_seconds": heaviest,
            "launcher_limits_check_minutes": math.ceil(heaviest / 60) + boot + upload,
            "margin_rule_minutes": margin_rule, "timeout_rule_minutes": timeout_rule,
            "floor_minutes": int(policy["instance_floor_minutes"]),
            "MG_INSTANCE_MAX_MINUTES_minimum": minimum,
            "MG_INSTANCE_MAX_MINUTES": math.ceil(minimum / 30) * 30,
            "MG_SCAN_TIMEOUT": timeout}


def measured_generate(source: str, baseline: dict, attempt: dict, boxes: list[dict],
                      policy: dict) -> dict:
    policy = _policy(policy)
    urls, names, shard_count = launcher_inputs(source)
    for what, table in (("baseline", baseline), ("attempt", attempt)):
        if set(table) != set(names):
            raise ValueError(f"{what} coverage mismatch: missing={sorted(set(names) - set(table))}, "
                             f"extra={sorted(set(table) - set(names))}")
    for url, name in zip(urls, names, strict=True):
        if attempt[name].get("url") not in (None, url):
            raise ValueError(f"attempt url mismatch for {name}: {attempt[name]['url']}")
    for box in boxes:
        if set(box) - set(names):
            raise ValueError(f"box repositories outside the launcher: {sorted(set(box) - set(names))}")
    boot = int(launcher_constant(source, "BOOTSTRAP_RESERVE_MINUTES"))
    upload = int(launcher_constant(source, "UPLOAD_RESERVE_MINUTES"))
    prices = {"observed_spot": float(policy["observed_spot_usd_per_hour"]),
              "launcher_spot_estimate": launcher_constant(source, "SPOT_HOURLY_USD"),
              "on_demand_ceiling": launcher_constant(source, "ONDEMAND_HOURLY_USD")}
    limit, timeout = policy["plan_limit_seconds"], policy["scan_timeout_seconds"]
    # The newest box that ran a repository speaks for it (boxes oldest first).
    near: dict[str, dict] = {}
    for box in boxes:
        for name, record in box.items():
            if record["kind"] != "not_run":
                near[name] = record
    box_seen = {name: record for box in boxes for name, record in box.items()}
    classes = {name: lang_class(baseline[name]["languages"]) for name in names}
    ratios: dict[str, list[float]] = {}
    excess = []
    for name, record in near.items():
        if record["kind"] == "completed":
            ratios.setdefault(classes[name], []).append(
                record["seconds"] / baseline[name]["baseline_wall_seconds"])
            if attempt[name]["kind"] == "completed":
                excess.append(record["seconds"] - attempt[name]["seconds"])
    if not ratios:
        raise ValueError("no completed near-final measurement")
    every = max(r for v in ratios.values() for r in v)
    class_ratio = {c: max(max(v), 1.0) for c, v in ratios.items()}
    attempt_excess = max([0, *excess])
    rows = []
    for index, (url, name) in enumerate(zip(urls, names, strict=True)):
        base, att, box = baseline[name], attempt[name], near.get(name)
        r1057 = base["baseline_wall_seconds"]
        ratio = class_ratio.get(classes[name], max(every, 1.0))
        # A scan still running, timed out or failed after N s needs at least N s.
        lower = [(f"{label}_{rec['kind']}", rec["seconds"], rec["source"])
                 for label, rec in (("near_final", box), ("slower_engine", att))
                 if rec and rec["kind"] in ("lower_bound", "failed") and rec["seconds"]]
        if box and box["kind"] == "completed":
            time_class = "near_final"
            candidates = [("near_final_measurement", box["seconds"], box["source"])]
        elif att["kind"] == "completed":
            time_class = "slower_engine_upper_bound"
            candidates = [("slower_engine_plus_excess", att["seconds"] + attempt_excess, att["source"]),
                          ("round1057", r1057, base["log"]), *lower]
        else:
            time_class = "unmeasured"
            candidates = [("round1057_x_class_ratio", math.ceil(r1057 * ratio), base["log"]),
                          ("round1057", r1057, base["log"]), *lower]
        basis, uncapped, _ = max(candidates, key=lambda c: (c[1], c[0]))
        weight = min(uncapped, timeout)
        flags = []
        if uncapped > limit:
            flags.append("over_plan_limit")
        if box and box["kind"] != "completed":
            flags.append(f"near_final_{box['kind']}")
        if time_class == "unmeasured" and any(c[0].endswith("_lower_bound") for c in lower):
            flags.append("lower_bounds_only")
        if time_class != "near_final" and weight >= policy["doubt_threshold_seconds"]:
            flags.append("no_near_final_and_heavy")
        if time_class == "near_final" and weight >= policy["near_limit_fraction"] * limit:
            flags.append("near_final_within_margin_of_limit")
        languages = base["languages"]
        changes = [
            f"{c['id']}(" + ",".join(f"{lang}:{languages[lang]}" for lang in c["languages"]
                                     if languages.get(lang)) + ")"
            for c in policy.get("later_engine_changes", [])
            if any(languages.get(lang) for lang in c["languages"])
        ]
        seen = box_seen.get(name)
        rows.append({
            "index": index, "repo": name, "url": url, "lang_class": classes[name],
            "rows": base["rows"], "languages": languages, "later_changes": changes,
            "round1057_seconds": r1057, "round1057_source": f"{base['log']}:{base.get('log_line', '')}",
            "attempt": {k: att[k] for k in ("shard", "raw_status", "kind", "seconds", "exit_code", "source")},
            "box": seen and {k: seen[k] for k in ("status", "kind", "seconds", "wrapper_seconds", "source")},
            "time_class": time_class, "weight_basis": basis, "uncapped_seconds": uncapped,
            "weight_seconds": weight, "capped_at_scan_timeout": uncapped > timeout,
            "flags": flags, "solo": bool(flags),
        })
    weights = [r["weight_seconds"] for r in rows]

    def describe(members: list[list[int]]) -> list[dict]:
        return [{"shard": k + 1, "planned_seconds": sum(weights[i] for i in group),
                 "planned_minutes": sum(weights[i] for i in group) // 60,
                 "repos": [{"name": rows[i]["repo"], "weight_seconds": weights[i],
                            "time_class": rows[i]["time_class"], "flags": rows[i]["flags"]}
                           for i in group]}
                for k, group in enumerate(members)]

    launcher_plan = describe(lpt_shards(weights, shard_count))
    plan = describe(lpt_shards(weights, shard_count, [r["solo"] for r in rows]))
    solo_count = sum(r["solo"] for r in rows)
    ordinary = plan[solo_count:]
    unmeasured = {r["repo"] for r in rows if r["time_class"] == "unmeasured"}
    controls = sorted(ordinary, key=lambda s: (-sum(x["name"] in unmeasured for x in s["repos"]),
                                               -s["planned_seconds"], s["shard"]))
    control_ids = {s["shard"] for s in controls[:policy["control_shards"]]}
    for shard in plan:
        shard["wave"] = 1 if shard["shard"] <= solo_count or shard["shard"] in control_ids else 2
        shard["role"] = ("solo" if shard["shard"] <= solo_count else
                         "control" if shard["shard"] in control_ids else "ordinary")
    waves = {}
    # "launcher": one launch of the launcher's own plan (what exists today);
    # "1" and "2": the two waves of the solo plan.
    for wave in ("launcher", 1, 2):
        members = launcher_plan if wave == "launcher" else [s for s in plan if s["wave"] == wave]
        limits = _wave_limits(members, policy, boot, upload) if members else None
        hours = sum(s["planned_seconds"] / 3600 + boot / 60 for s in members)
        cap_hours = len(members) * limits["MG_INSTANCE_MAX_MINUTES"] / 60 if limits else 0
        waves[str(wave)] = {
            "shards": [s["shard"] for s in members], "instances": len(members),
            "flagged": [r["name"] for s in members for r in s["repos"] if r["flags"]],
            "planned_hours": sum(s["planned_seconds"] for s in members) / 3600, "limits": limits,
            "expected_instance_hours": hours, "limit_instance_hours": cap_hours,
            "cost_usd": {label: {"expected": round(hours * price, 2), "every_instance_to_its_limit":
                                 round(cap_hours * price, 2)} for label, price in prices.items()},
        }
    completed_pairs = [(near[n]["seconds"], attempt[n]["seconds"]) for n in near
                       if near[n]["kind"] == "completed" and attempt[n]["kind"] == "completed"
                       and attempt[n]["seconds"] >= 1000]
    scale = max(b / a for b, a in completed_pairs) if completed_pairs else None
    scaled_total = sum(
        min(math.ceil(r["attempt"]["seconds"] * scale), timeout)
        if scale and r["time_class"] == "slower_engine_upper_bound" and r["attempt"]["seconds"] >= 1000
        else r["weight_seconds"] for r in rows)
    return {
        "formula": "measured planning weights (see generate_active_findings_weights.py, measured mode)",
        "policy": policy, "weight_count": len(weights), "total_weight_seconds": sum(weights),
        "weights_sha256": hashlib.sha256(" ".join(map(str, weights)).encode()).hexdigest(),
        "class_ratios_near_final_over_round1057": {
            c: {"n": len(v), "min": round(min(v), 3), "max": round(max(v), 3), "chosen": round(class_ratio[c], 3)}
            for c, v in sorted(ratios.items())},
        "all_classes_ratio": round(max(every, 1.0), 3),
        "attempt_excess_seconds": attempt_excess,
        "unscaled_policy": "slower-engine times are used unscaled (plus the excess); see the scaled variant",
        "scaled_variant": {"ratio": scale, "applies_to": "slower_engine_upper_bound rows of at least 1,000 s",
                           "basis": "largest near-final/attempt ratio over completed pairs of at least 1,000 s",
                           "total_weight_seconds": scaled_total},
        "counts": dict(Counter(r["time_class"] for r in rows)),
        "flagged": [r["repo"] for r in sorted(rows, key=lambda r: (-r["weight_seconds"], r["index"]))
                    if r["solo"]],
        "reserves_minutes": {"bootstrap": boot, "upload": upload},
        "prices_usd_per_hour": prices,
        "launcher_lpt_plan": launcher_plan, "plan": plan, "waves": waves,
        "repos": rows,
    }


TIMES_COLUMNS = (
    "index", "repo", "lang_class", "r1057_rows", "rust_rows", "ts_js_rows", "csharp_rows",
    "r1057_s", "r1057_source", "attempt_shard", "attempt_status", "attempt_kind", "attempt_s",
    "attempt_source", "box_status", "box_wall_s", "box_wrapper_s", "box_source", "later_changes",
    "time_class", "weight_s", "weight_basis", "uncapped_s", "capped_at_scan_timeout", "flags",
    "plan_shard", "wave",
)


def times_tsv(manifest: dict) -> str:
    where = {r["name"]: (s["shard"], s["wave"]) for s in manifest["plan"] for r in s["repos"]}
    out = ["\t".join(TIMES_COLUMNS)]
    for r in manifest["repos"]:
        langs, att, box = r["languages"], r["attempt"], r["box"] or {}
        shard, wave = where[r["repo"]]
        values = [
            r["index"], r["repo"], r["lang_class"], r["rows"], langs.get("rust", 0),
            langs.get("typescript", 0) + langs.get("javascript", 0), langs.get("csharp", 0),
            r["round1057_seconds"], r["round1057_source"], att["shard"], att["raw_status"], att["kind"],
            att["seconds"] if att["seconds"] is not None else "", att["source"],
            box.get("status", ""), box.get("seconds") or "", box.get("wrapper_seconds") or "",
            box.get("source", ""), ";".join(r["later_changes"]), r["time_class"], r["weight_seconds"],
            r["weight_basis"], r["uncapped_seconds"], int(r["capped_at_scan_timeout"]),
            ";".join(r["flags"]), shard, wave,
        ]
        out.append("\t".join(str(v) for v in values))
    return "\n".join(out) + "\n"


def plan_json(manifest: dict) -> dict:
    return {
        "schema_version": "metricguard.round_wave_plan.v1",
        "weights_sha256": manifest["weights_sha256"],
        "placement": "flagged repositories alone in shards 1..F (heaviest first), then the launcher's LPT over the rest",
        "waves": manifest["waves"],
        "shards": [{"shard": s["shard"], "wave": s["wave"], "role": s["role"],
                    "planned_seconds": s["planned_seconds"], "planned_minutes": s["planned_minutes"],
                    "repos": s["repos"]} for s in manifest["plan"]],
    }


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--launcher", type=Path, default=Path(__file__).with_name(
        "open_ec2_active_findings_scan.sh"))
    parser.add_argument("--cost-file", type=Path, help="cost mode (forecast weights)")
    parser.add_argument("--round", type=Path, action="append", required=True,
                        help="repeat for disjoint baseline main and supplement rounds")
    parser.add_argument("--pins-file", type=Path)
    parser.add_argument("--measured-policy", type=Path,
                        help="measured mode: scripts/ec2/measured_weights_policy.json")
    parser.add_argument("--attempt", type=Path,
                        help="measured mode: shard folders of an earlier full-round attempt")
    parser.add_argument("--box-timing", type=Path, action="append", default=[],
                        help="measured mode: a verification box's TIMING.tsv; repeat oldest first")
    parser.add_argument("--times-tsv", type=Path, help="measured mode: per-repository time table")
    parser.add_argument("--plan-json", type=Path, help="measured mode: the two-wave plan")
    parser.add_argument("--manifest", type=Path, required=True)
    parser.add_argument("--write-launcher", action="store_true")
    args = parser.parse_args()
    measured = args.measured_policy is not None
    if measured and (args.cost_file or args.pins_file or not args.attempt or not args.box_timing):
        parser.error("--measured-policy needs --attempt and --box-timing, and no --cost-file/--pins-file")
    if not measured and (args.cost_file is None or args.attempt or args.box_timing
                         or args.times_tsv or args.plan_json):
        parser.error("cost mode needs --cost-file and takes no measured-mode option")
    source = args.launcher.read_text()
    try:
        if measured:
            boxes = [box_results(path) for path in args.box_timing]
            manifest = measured_generate(
                source, baseline_reports(args.round), attempt_results(args.attempt), boxes,
                json.loads(args.measured_policy.read_text()))
            manifest["inputs"] = {
                "policy": str(args.measured_policy), "policy_sha256": digest(args.measured_policy),
                "rounds": [str(p) for p in args.round], "attempt": str(args.attempt),
                "box_timing": [{"path": str(p), "sha256": digest(p)} for p in args.box_timing],
            }
        else:
            costs = json.loads(args.cost_file.read_text())
            pins = json.loads(args.pins_file.read_text()) if args.pins_file else None
            manifest = generate(source, costs, baseline_reports(args.round), pins)
            manifest["inputs"] = {
                "cost_file": str(args.cost_file), "cost_file_sha256": digest(args.cost_file),
                "rounds": [str(p) for p in args.round],
                "pins_file": str(args.pins_file) if args.pins_file else None,
                "pins_sha256": digest(args.pins_file) if args.pins_file else None,
            }
        block = weight_block(manifest, "measured planning weights" if measured else "forecasts")
        updated, count = re.subn(r"^REPO_WEIGHTS_SEC=\(\n.*?^\)", block, source,
                                 flags=re.M | re.S)
        if count != 1:
            raise ValueError("expected exactly one positional weight block")
        args.manifest.write_text(json.dumps(manifest, indent=2) + "\n")
        if args.times_tsv:
            args.times_tsv.write_text(times_tsv(manifest))
        if args.plan_json:
            args.plan_json.write_text(json.dumps(plan_json(manifest), indent=2) + "\n")
        if args.write_launcher:
            args.launcher.write_text(updated)
        print(block)
    except (OSError, ValueError, KeyError, TypeError, IndexError) as exc:
        parser.exit(2, f"weight generation refused: {exc}\n")


if __name__ == "__main__":
    main()
