#!/usr/bin/env python3
"""Rebuild positional LPT weights for the active-findings launcher.

No scans, subprocesses or network access. See the recipe above REPO_WEIGHTS_SEC
in open_ec2_active_findings_scan.sh. Two modes:
  * cost mode (--cost-file): a weight is ceil(baseline elapsed seconds +
    forecast classification seconds); the baseline's old classification is
    retained as conservative overhead.
  * measured mode (--measured-policy): a weight is a measured scan time (the
    newest verification box or partial round, else an earlier full-round
    attempt, else round 1057 scaled by its class's measured ratio), with the
    flags, step 1's repository list (MG_REPOS_FILE), the plain plan (step 2),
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
from functools import cache
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[2]))

from scripts.audit import public_report_corpus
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


def pinned_collision_names(source: str) -> set[str]:
    pinned = re.search(r'^PINNED_COLLISION_NAMES="([^"]*)"', source, re.M)
    if pinned is None:
        raise ValueError("missing PINNED_COLLISION_NAMES")
    return set(pinned[1].split())


def report_names(urls: list[str], pinned: set[str]) -> list[str]:
    """The launcher's report names for one URL list (its COLLISION_NAMES rule):
    a basename under more than one org, or a pinned one, is org-prefixed. A
    round launched with MG_REPOS_FILE applies the rule to its own list."""
    basenames = [url.rsplit("/", 1)[1][:-4] for url in urls]
    collisions = {name for name, n in Counter(basenames).items() if n > 1} | pinned
    names = [
        f"{url.split('/')[-2]}-{name}" if name in collisions else name
        for url, name in zip(urls, basenames, strict=True)
    ]
    if len(set(names)) != len(names):
        raise ValueError("report-name collision")
    return names


def launcher_inputs(source: str) -> tuple[list[str], list[str], int]:
    block = source.split("\nREPOS=(", 1)[1].split("\n)", 1)[0]
    urls = re.findall(r'^\s*"(https://github\.com/[^"\s]+\.git)"', block, re.M)
    if not urls or len(set(urls)) != len(urls):
        raise ValueError("launcher REPOS must be nonempty and unique")
    names = report_names(urls, pinned_collision_names(source))
    shards = re.search(r"^NUM_SHARDS=(\d+)$", source, re.M)
    if shards is None or int(shards[1]) < 1:
        raise ValueError("missing positive NUM_SHARDS")
    return urls, names, int(shards[1])


def baseline_reports(rounds: list[Path], files: dict[str, dict[str, str]] | None = None) -> dict[str, dict]:
    """Use only terminal root logs and their colocated raw reports.

    No attempt trees, live logs, public/grouped projections or arbitrary glob
    precedence. Overlapping successful repo results are ambiguous and refused.
    The raw (developer) report is the round resolver's content-paired selection
    (scripts/audit/public_report_corpus.py), never a file-name suffix; it must
    sit beside the terminal log that names its repository. files, when given,
    receives per round the SHA-256 of every terminal log and raw report read
    here (the resolver's own pairing reads are not listed).
    """
    result = {}
    for root in rounds:
        ledger = None if files is None else files.setdefault(str(root), {})
        logs = sorted(root.glob("shard-S*/shard-S*.log"))
        terminal = [p for p in logs if p.name == f"{p.parent.name}.log"]
        if not terminal:
            raise ValueError(f"no root shard logs in {root}")
        paired = developer_reports(root)
        for log in terminal:
            text = _read(log, ledger).decode(errors="replace")
            for line_number, line in enumerate(text.splitlines(), 1):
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
                raw = _read(report, ledger)
                data = json.loads(raw)
                findings = data.get("findings")
                if not isinstance(findings, list) or len(findings) != int(fields["findings"]):
                    raise ValueError(f"raw report/log count mismatch: {report}")
                source = data["provenance"]["source"]
                commit = source.get("repository_commit")
                if not isinstance(commit, str) or not re.fullmatch(r"[0-9a-f]{40}", commit):
                    raise ValueError(f"missing full source commit: {report}")
                languages = Counter(row.get("language") or "unknown" for row in findings)
                result[name] = {
                    "report": str(report), "report_sha256": hashlib.sha256(raw).hexdigest(),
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
# shard folders of an earlier full-round attempt (attempt_results), one or
# more verification-box TIMING.tsv files (box_results), the folders of finished
# rounds that covered some repositories (partial_round_results, e.g. step 1),
# plus the policy file (scripts/ec2/measured_weights_policy.json) that holds
# the rules, limits, prices and step 1's extra repositories.
# Near-final runs are the boxes (oldest first) and then the partial rounds
# (oldest launch first, by their own _LAUNCH records); the newest one that ran
# a repository speaks for it. A box file carries no time, so a partial round
# always comes after every box: when it overrides a box run of the same
# repository, the manifest (partial_round_overrides_box) and the summary say
# so, per repository.
# Every time is rounded UP to whole seconds: a float to its ceiling; an integer
# reading (a whole-second clock difference: SCAN_RESULT, wall_s, heartbeats)
# as recorded; two readings of one scan (the shard log's SCAN_RESULT and the
# guard's elapsed_seconds) give the larger. A guard stop (GUARD_STOPS) with
# its own elapsed_seconds is read at that time. A heartbeat.json record times
# a scan only when the scan's own guard wrote it (scan_heartbeat): a record of
# a guarded step without a repository (GUARD_STEP_PHASES: the shard wrapper,
# finalize, the bootstrap and post-scan steps; and, where the record has the
# guard's "stacks" key, any record without the scan's "STACKS repo=<repo>"
# line) carries the last scan's name but the step's own elapsed time, and is
# not read as that scan's lower bound.
# Weight of a repository, in this order:
#   1. near_final: the newest near-final run completed it (OK): its time.
#   2. slower_engine_upper_bound: the attempt completed it: max(attempt
#      elapsed + the margin, round-1057 elapsed, any lower bound). The margin
#      is the largest excess a newest near-final completion showed over its own
#      completed attempt time: a small allowance for fixed overheads, never
#      above the policy's attempt_excess_cap_seconds. A larger excess refuses
#      unless its repository is acknowledged with a reason (--acknowledge-
#      excess); an acknowledged one is recorded and left out of the margin, and
#      its own weight is still its newest time. The slower engine's time is
#      not scaled down: the near-final/attempt ratio spans 0.07-0.87 on
#      completed rows and exceeds 1 on short ones.
#   3. unmeasured: no completed scan on either engine: max(round-1057 elapsed
#      x the largest near-final/round-1057 ratio of its language class (all
#      classes when the class has no near-final row; never below 1), every
#      lower bound seen on either engine). The ratios are taken over every
#      completed near-final record (every box and every partial round), not
#      only each repository's newest one, so a newer failed run does not drop
#      an older completed ratio; each estimate names the repository and the
#      record that set its ratio.
# A weight never exceeds the scan timeout, which stops the scan; a capped
# weight is flagged. Flags (FLAG_RULES) are reasons for doubt; every repository
# with a flag other than the informational never_reached, plus the policy's
# extra repositories, is in step 1's list; while the list is shorter than
# first_step_max_instances it is filled with never-reached repositories,
# heaviest estimate first (step1_fill_with_never_reached). Writing a longer
# list refuses; a regeneration that does not write it does not. The launcher
# runs the list through MG_REPOS_FILE, one repository per instance. Step 2 is
# the launcher's plain LPT plan. Every estimate names its ratio and the run
# that set it (manifest "estimates"); "estimated_in_step2" names every
# repository the plan holds on an estimate. The manifest's inputs record the
# SHA-256 of every file read (inputs.files_read), so a later reader can prove
# what a table was made from.
FLAG_RULES = {
    "planned_over_limit": "its weight before the cap is above the plan limit",
    "measured_over_limit": "a time on the earlier attempt or a later run (completed, timed out, "
                           "still running or failed) is above the plan limit, whatever a later run says",
    "started_not_completed": "a run of it started on the attempt, a box or a partial round and none "
                             "completed (a failure or cut time is a lower bound only)",
    "never_reached": "no run of it started on the attempt, a box or a partial round; its weight is an "
                     "estimate (informational: it selects the repository for step 1 only to fill room "
                     "under the cap)",
    "newest_run_incomplete": "its newest near-final run timed out, was cut or failed",
    "heavy_without_newest_time": "at or above the doubt threshold without a completed near-final time",
    "newest_time_near_limit": "its completed near-final time is within the near-limit fraction of the plan limit",
}
INFORMATIONAL_FLAGS = frozenset({"never_reached"})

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
# A shard is finished when it holds exactly one of these for its launch.
MIXED_MARKER = "_FINISHED_WITH_EXCEPTIONS"
TERMINAL_MARKERS = ("_DONE", "_FAILED", "_UPLOAD_FAILED", "_SPOT_INTERRUPTED", MIXED_MARKER)
USE_HELD_TIMING = False  # Owner acceptance is required for this timing input.
TERMINAL_SCHEMA = "metricguard.shard_terminal.v1"
# The guard's stop statuses (stall_guard.run_step: with elapsed_seconds and
# exit 124; stall_guard.finalize copies a watchdog state onto RUNNING rows
# without one). A stop is a lower bound, never a completed time.
GUARD_STOPS = frozenset({"TIMED_OUT", "STALLED", "INTERRUPTED", "INSTANCE_DEADLINE"})
# Phases of the guard's records that do not time a scan (review N1).
# stall_guard.heartbeat() labels a record written without a repository with the
# last scan's pointer repository (its current_identity()), but the elapsed time
# is the guarded step's own: the shard-wrapper guard
# (run_active_findings_shard.sh, --phase shard-wrapper), every mg_guard step of
# the user data and the shard helper (boot, engine, clone, pin, source, C#
# pre-scan, health-validation, source-attribution), finalize, init ("boot"),
# the CPU probe and run_step's deadline-at-start record. The scan guard's
# phase is "scan" or a SCAN_PHASE name from the scan log. A test compares this
# list with every --phase and mg_guard step written in the scripts.
GUARD_STEP_PHASES = frozenset({
    "shard-wrapper", "finalize", "boot", "cpu_observation_unavailable", "instance_deadline",
    "repo-pins", "boot-packages", "boot-go", "boot-dotnet", "engine-clone", "engine-checkout",
    "engine-install", "engine-build", "go-build-declaration", "source-dependencies",
    "source-dependencies-optional", "source-assignment", "source-manifest", "source-ownership", "csharp-pre-scan",
    "health-validation", "source-attribution",
})
# Per-repository steps of the shard helper: clone-<name>, pin-fetch-<name>, ...
GUARD_STEP_PHASE_PREFIXES = ("clone-", "pin-")


def guard_step_phase(phase: object) -> bool:
    """True when a heartbeat.json phase is a guarded step's, not a scan's."""
    return isinstance(phase, str) and (phase in GUARD_STEP_PHASES or phase.startswith(GUARD_STEP_PHASE_PREFIXES))


def scan_heartbeat(body: dict) -> tuple[bool, str]:
    """Whether a heartbeat.json record times its repository's scan, and why not.

    Where the record has a "stacks" key (the current guard writes it in every
    heartbeat), it decides: run_step passes its sampler's line, "STACKS
    repo=<repo> ...", only when it guards that repository's scan; a guarded
    step without a repository writes "" there whatever its phase, even when
    run_step took a SCAN_PHASE name from that step's own log (review 1,
    finding 3; stall_guard.py run_step and StackSampler.line). Records without
    the key (the earlier attempt's guard) are judged by their phase alone."""
    phase = body.get("phase")
    if guard_step_phase(phase):
        return False, f"phase {phase}"
    if "stacks" in body:
        stacks = body.get("stacks")
        if not (isinstance(stacks, str) and stacks.startswith(f"STACKS repo={body.get('repo')} ")):
            return False, f"phase {phase}, no scan stacks line"
    return True, ""


def _read(path: Path, files: dict[str, str] | None) -> bytes:
    """A file's bytes; with a ledger, its SHA-256 is recorded under its path (N12)."""
    data = path.read_bytes()
    if files is not None:
        files[str(path)] = hashlib.sha256(data).hexdigest()
    return data


def files_listing(root: Path, files: dict[str, str]) -> dict:
    """The files read under one input root: path relative to the root ->
    SHA-256, and one SHA-256 over the sorted "path<TAB>sha256" lines."""
    base = Path(root).resolve()
    relative = {}
    for name, sha in files.items():
        path = Path(name).resolve()
        relative[str(path.relative_to(base)) if path.is_relative_to(base) else str(path)] = sha
    listing = "".join(f"{name}\t{sha}\n" for name, sha in sorted(relative.items()))
    return {"path": str(root), "count": len(relative), "sha256": hashlib.sha256(listing.encode()).hexdigest(),
            "files": dict(sorted(relative.items()))}
# The launcher's attempt id: <UTC %Y%m%dT%H%M%SZ>-<pid> (open_ec2_active_findings_scan.sh).
ATTEMPT_TIME = re.compile(r"([0-9]{8}T[0-9]{6}Z)-[0-9]+")
# Attempt-reader kinds as near-final kinds (a run with no time at all is a
# failure without seconds, as the box's NO_RESULT).
PARTIAL_KINDS = {"completed": "completed", "lower_bound": "lower_bound", "failed": "failed",
                 "no_result": "failed", "not_reached": "not_run"}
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


def launcher_volume(source: str) -> dict:
    """The instance volume the launcher's run-instances call requests."""
    size = re.findall(r"^DISK_SIZE=([0-9]+)$", source, re.M)
    ebs = re.findall(r'\\"VolumeSize\\":\$\{DISK_SIZE\},\\"VolumeType\\":\\"([a-z0-9]+)\\",'
                     r'\\"Iops\\":([0-9]+),\\"Throughput\\":([0-9]+)', source)
    if len(size) != 1 or len(ebs) != 1 or ebs[0][0] != "gp3":
        raise ValueError("launcher volume not found: need one DISK_SIZE and one gp3 block-device mapping")
    return {"type": "gp3", "size_gb": int(size[0]), "iops": int(ebs[0][1]),
            "throughput_mb_s": int(ebs[0][2])}


def volume_usd_per_hour(volume: dict, price: dict) -> float:
    """gp3 list price per instance-hour: storage, plus IOPS and throughput
    above the included baseline (policy volume_price)."""
    month = (volume["size_gb"] * price["usd_per_gb_month"]
             + max(0, volume["iops"] - price["included_iops"]) * price["usd_per_iops_month"]
             + max(0, volume["throughput_mb_s"] - price["included_throughput_mb_s"])
             * price["usd_per_mb_s_month"])
    return month / price["hours_per_month"]


def _seconds(value: object, what: str) -> int:
    if isinstance(value, bool) or not isinstance(value, (int, float)) or not math.isfinite(value) \
            or value < 0:
        raise ValueError(f"{what}: expected nonnegative seconds, got {value!r}")
    return math.ceil(value)


def attempt_results(root: Path, files: dict[str, str] | None = None) -> dict[str, dict]:
    """One earlier full-round attempt, read from its shard folders.

    Each shard-S<N>/ holds repo_status.json (every repository of the shard,
    the guard's status), the terminal shard-S<N>.log when the shard finished
    (SCAN_RESULT lines, the round-1057 definition of elapsed), heartbeat.json
    and shard-S<N>.live.log (SCAN_WRAPPER_HEARTBEAT elapsed of a scan still
    running; the root log's too). Kinds: completed, lower_bound (running,
    timed out, stalled, interrupted or cut by the deadline when the attempt
    ended: GUARD_STOPS), failed (time to a failure), no_result (started, no
    time at all), not_reached. Each entry names its reading: scan_result,
    guard_elapsed, log_heartbeat or heartbeat_json. A heartbeat.json of a
    guarded step (guard_step_phase) is not a scan's time: it is named in the
    entry's ignored_heartbeat, never read (review N1). files, when given,
    receives the SHA-256 of every file read.
    """
    shards = sorted(root.glob("shard-S*"), key=lambda p: int(p.name[7:]) if p.name[7:].isdigit() else -1)
    shards = [p for p in shards if p.is_dir() and re.fullmatch(r"shard-S[0-9]+", p.name)]
    if not shards:
        raise ValueError(f"no shard folders in {root}")
    result: dict[str, dict] = {}
    for shard in shards:
        status_path = shard / "repo_status.json"
        status = json.loads(_read(status_path, files))
        if status.get("schema_version") != REPO_STATUS_SCHEMA or not isinstance(status.get("repos"), list):
            raise ValueError(f"unexpected repo status file: {status_path}")
        finals: dict[str, tuple[str, int, str]] = {}
        log = shard / f"{shard.name}.log"
        live = shard / f"{shard.name}.live.log"
        texts = {path: _read(path, files).decode(errors="replace") for path in (log, live) if path.is_file()}
        for number, line in enumerate(texts.get(log, "").splitlines(), 1):
            if not line.startswith("SCAN_RESULT "):
                continue
            fields = dict(re.findall(r"(\w+)=([^ ]+)", line))
            wall = re.fullmatch(r"([0-9]+)s", fields.get("elapsed", ""))
            if wall is None or fields.get("repo") in finals:
                raise ValueError(f"bad or duplicate SCAN_RESULT at {log}:{number}")
            finals[fields["repo"]] = (fields.get("status", ""), int(wall[1]), f"{log}:{number}")
        # (seconds, source, reading) of the latest heartbeat of each repository.
        beats: dict[str, tuple[int, str, str]] = {}
        # The wrapper log is uploaded as the root log by the shard's exit path
        # and the watchdog, so its heartbeats count as well as the live copy's.
        for path, text in texts.items():
            for number, line in enumerate(text.splitlines(), 1):
                beat = re.match(r"SCAN_WRAPPER_HEARTBEAT repo=(\S+) elapsed=([0-9]+)s", line)
                if beat and int(beat[2]) >= beats.get(beat[1], (-1, "", ""))[0]:
                    beats[beat[1]] = (int(beat[2]), f"{path}:{number}", "log_heartbeat")
        ignored: dict[str, dict] = {}
        heartbeat = shard / "heartbeat.json"
        if heartbeat.is_file():
            body = json.loads(_read(heartbeat, files))
            repo, elapsed, phase = body.get("repo"), body.get("elapsed_seconds"), body.get("phase")
            if repo and isinstance(elapsed, (int, float)) and elapsed > 0:
                seconds = _seconds(elapsed, str(heartbeat))
                timed, why = scan_heartbeat(body)
                if not timed:
                    ignored[repo] = {"phase": phase, "seconds": seconds, "source": str(heartbeat), "why": why}
                elif seconds >= beats.get(repo, (-1, "", ""))[0]:
                    beats[repo] = (seconds, str(heartbeat), "heartbeat_json")
        names = set()
        for position, record in enumerate(status["repos"]):
            name, raw = record.get("name"), record.get("status")
            if not isinstance(name, str) or not re.fullmatch(r"[A-Za-z0-9._-]+", name) or name in result:
                raise ValueError(f"unsafe or duplicate repository in {status_path}: {name!r}")
            names.add(name)
            source = f"{status_path}#repos[{position}]"
            entry = {"shard": shard.name, "raw_status": raw, "url": record.get("url"),
                     "exit_code": record.get("exit_code"), "kind": "not_reached",
                     "seconds": None, "source": source, "reading": None}
            if name in ignored:
                entry["ignored_heartbeat"] = ignored[name]
            # Upward rounding (section comment): the guard's float to its
            # ceiling; with the shard log's integer for the same scan, the
            # larger reading (the log line on a tie).
            guard = ([(_seconds(record["elapsed_seconds"], source), source, "guard_elapsed")]
                     if record.get("elapsed_seconds") is not None else [])
            if raw == "CLONE_FAILED" and name in finals:
                raise ValueError(f"{source}: a clone failure cannot own a SCAN_RESULT")
            if name in finals:
                final, seconds, where = finals[name]
                kind = {"OK": "completed", "TIMEOUT": "lower_bound"}.get(final, "failed")
                seconds, where, reading = max([(seconds, where, "scan_result"), *guard],
                                              key=lambda reading: reading[0])
                entry.update(kind=kind, seconds=seconds, source=where, raw_status=f"{raw}/{final}",
                             reading=reading)
            elif raw in ("SCANNED", "EXITED") and guard:
                code = record.get("exit_code")
                kind = ("completed" if code in COMPLETED_EXITS else
                        "lower_bound" if code in TIMEOUT_EXITS else "failed")
                entry.update(kind=kind, seconds=guard[0][0], reading="guard_elapsed")
            elif raw in GUARD_STOPS and guard:
                # run_step's own stop record (stall_guard.run_step: the stop
                # status, elapsed_seconds and exit 124): its time is the
                # reading of this scan's stop (review N1).
                entry.update(kind="lower_bound", seconds=guard[0][0], reading="guard_elapsed")
            elif raw in ("RUNNING", "FAILED", "STARTED") or raw in GUARD_STOPS:
                # Started and not completed: a lower bound from the guard's
                # elapsed time or the latest heartbeat of this scan; with
                # neither, a run without any time (never a completed one).
                readings = [*([beats[name]] if name in beats else []), *guard]
                if readings:
                    seconds, where, reading = max(readings, key=lambda reading: reading[0])
                    entry.update(kind="lower_bound", seconds=seconds, source=where, reading=reading)
                else:
                    entry.update(kind="no_result", note=f"{raw}: started, no elapsed time recorded")
            elif raw not in ("NOT_REACHED", "NOT_STARTED", "CLONE_FAILED"):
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
                        "source": f"{path}:{number}", "origin": "box"}
    return result


def json_object(data: bytes, path: Path) -> dict:
    def unique(pairs: list[tuple[str, object]]) -> dict:
        obj = dict(pairs)
        if len(obj) != len(pairs):
            raise ValueError("duplicate JSON member")
        return obj

    try:
        value = json.loads(data, object_pairs_hook=unique)
    except ValueError as exc:
        raise ValueError(f"{path} is not JSON: {exc}") from exc
    if not isinstance(value, dict):
        raise ValueError(f"{path} must contain a JSON object")
    return value


def repository_shas(data: bytes, path: Path) -> dict[str, str]:
    try:
        value = json_object(data, path)
    except ValueError as exc:
        if "must contain a JSON object" in str(exc):
            raise ValueError(f"{path} is not a repository SHA object") from exc
        raise
    if any(not re.fullmatch(r"[A-Za-z0-9._-]+", name) or name in (".", "..")
           or not isinstance(sha, str) or not re.fullmatch(r"[0-9a-f]{40}", sha)
           for name, sha in value.items()):
        raise ValueError(f"{path} is not a repository SHA object of names to 40-hex commits")
    return value


def report_path_conflicts(names: list[str]) -> list[str]:
    """Report filenames that would be written by multiple repositories of one shard."""
    paths = Counter(path for name in names for path in public_report_corpus.scan_artifact_names(name))
    return sorted(path for path, count in paths.items() if count > 1)


def read_mixed_shard(shard: Path, launch: dict[str, str], urls: list[str], names: list[str],
                     files: dict[str, str] | None = None) -> tuple[dict, dict, dict[str, str]]:
    """Use the shared custody decoder, then bind its result to the checked plan."""
    marker_path = shard / MIXED_MARKER

    @cache
    def read(key: str) -> bytes | None:
        path = shard / key
        return _read(path, files) if path.is_file() else None

    def has_content(key: str) -> bool:
        path = shard / key
        with path.open("rb") as stream:
            present = bool(stream.read(1))
            if files is not None:
                stream.seek(0)
                files[str(path)] = hashlib.file_digest(stream, "sha256").hexdigest()
        return present

    try:
        bind = public_report_corpus.bind_mixed_terminal
        source_shas = public_report_corpus.mixed_source_shas
        publication_errors = public_report_corpus.mixed_publication_errors
    except AttributeError as exc:
        raise ValueError(f"{marker_path}: mixed terminal requires the shared round reader") from exc
    try:
        conflicts = report_path_conflicts(names)
        if conflicts:
            raise ValueError(f"checked plan has conflicting report paths: {conflicts}")
        markers = [name for name in TERMINAL_MARKERS if (shard / name).is_file()]
        mixed = bind(markers, read, round_name=launch["round"], shard_name=launch["shard"])
        marker, status = mixed["marker"], mixed["status"]
        if ([row["name"] for row in status["repos"]] != names or
                [row["url"] for row in status["repos"]] != urls):
            raise ValueError("terminal inventory differs from the checked plan")
        roster = "".join(f"{url}\n" for url in urls).encode()
        if read("repos.txt") != roster:
            raise ValueError("repos.txt differs from the checked plan")
        if read("repo_status.json") != read(f"{mixed['prefix']}/repo_status.json"):
            raise ValueError("root and finished attempt repo_status.json differ")
        shas = source_shas(mixed, read)
        keys = {str(path.relative_to(shard)) for path in shard.rglob("*") if path.is_file()}
        # The shared reader binds both provenance sidecars under this attempt.
        errors = publication_errors(mixed, keys, read, has_content=has_content, source_shas=shas)
        if errors:
            raise ValueError("; ".join(f"{name}: {problem}" for name, problem in errors.items()))
    except (OSError, TypeError, ValueError) as exc:
        raise ValueError(f"{marker_path}: {exc}") from exc
    return marker, status, shas


def terminal_marker_message(text: str, path: Path) -> tuple[str, bool]:
    """A terminal marker's message and whether it was versioned.

    Since 2c7c5f1852 every marker is one line of JSON written by
    stall_guard.stamp_marker (schema metricguard.shard_terminal.v1) whose
    "message" holds the old one-line text; older markers are that text. Read
    as the launcher's recovery preflight reads them: a body that starts with
    "{" must be a valid versioned marker, or it is refused.
    """
    if path.name == MIXED_MARKER:
        raise ValueError(f"{path}: mixed terminal requires launch and repository inventory validation")
    if not text.lstrip().startswith("{"):
        return text, False
    try:
        value = json.loads(text)
    except ValueError as exc:
        raise ValueError(f"invalid versioned terminal marker {path}: {exc}") from exc
    identity = value.get("attempt_identity") if isinstance(value, dict) else None
    if not (isinstance(value, dict) and value.get("schema_version") == TERMINAL_SCHEMA
            and isinstance(identity, dict) and isinstance(identity.get("repo"), str) and identity["repo"]
            and all(type(identity.get(key)) is int and identity[key] > 0 for key in ("attempt", "sequence"))
            and isinstance(value.get("message"), str)):
        raise ValueError(f"invalid versioned terminal marker {path}")
    return value["message"], True


def _key_values(text: str) -> list[tuple[str, str]]:
    """key=value tokens of a one-line launch record or shard marker."""
    pairs = []
    for token in text.split():
        key, sep, value = token.partition("=")
        if sep and re.fullmatch(r"[A-Za-z_][A-Za-z0-9_]*", key):
            pairs.append((key, value))
    return pairs


def marker_names_launch(message: str, attempt: str, engine: str, shard_map: str) -> bool:
    """Whether a terminal marker's message names this launch, by exactly the
    rule of the launcher's recovery preflight (open_ec2_active_findings_scan.sh,
    the three `case " $_terminal_body " in` tests after the versioned marker is
    unwrapped). The shell's command substitution drops the message's trailing
    newlines; the result, padded with one space on each side, must contain
    " requested_engine=<engine> " or " engine=<engine> ", " map=<map> " and
    " attempt=<attempt> " (the _LAUNCH values; the recovery takes the attempt
    as _LAUNCH's last attempt= token). Nothing else in the message is read:
    another token, a repeated key or a reason text cannot refuse a marker the
    recovery accepts, and nothing the recovery refuses is accepted (review N7).
    """
    body = f" {message.rstrip(chr(10))} "
    return ((f" requested_engine={engine} " in body or f" engine={engine} " in body)
            and f" map={shard_map} " in body and f" attempt={attempt} " in body)


def partial_round_results(root: Path, source: str, expected_engine: str | None = None) -> dict:
    """A finished round that covered some of the launcher's repositories
    (launched with MG_REPOS_FILE, e.g. step 1), read as the newest measurement
    of exactly the repositories of its own _corpus.txt.

    The round's own records decide: _corpus.txt (the launcher's
    printf '%s\\n' of its URL list), each shard's _LAUNCH (round, shard,
    expected count, engine, attempt), its one terminal marker, repo_status.json
    and the shard logs read by attempt_results. Report names inside the round
    follow the launcher's collision rule over the round's own list; results are
    keyed by the corpus names of the same URLs. Refuses (ValueError): a corpus
    line that is not a launcher REPOS URL, or repeats; a shard without its
    launch record or without exactly one terminal marker of that launch (not a
    finished round); shards that disagree on round or engine; a status whose
    name, URL, round, engine, attempt or count does not match; a corpus
    repository without a status; an unknown status; an engine other than
    expected_engine. A marker belongs to its launch by marker_names_launch,
    the launcher's recovery rule; a _LAUNCH without its map is refused, as the
    recovery refuses it. Kinds as attempt_results, mapped by PARTIAL_KINDS;
    each record names its round and launch time. The result's "files" lists
    the SHA-256 of every file read (files_listing).
    """
    files: dict[str, str] = {}
    urls, names, _ = launcher_inputs(source)
    corpus_names = dict(zip(urls, names, strict=True))
    corpus_path = root / "_corpus.txt"
    if not corpus_path.is_file():
        raise ValueError(f"no _corpus.txt in {root} (not a round folder)")
    raw_corpus = _read(corpus_path, files)
    text = raw_corpus.decode()
    listed = text.split("\n")[:-1]
    if not text.endswith("\n") or not listed or "" in listed:
        raise ValueError(f"{corpus_path}: expected one URL per line, newline-terminated, no blank line")
    if len(set(listed)) != len(listed):
        raise ValueError(f"duplicate URL in {corpus_path}: {sorted(u for u, n in Counter(listed).items() if n > 1)}")
    outside = [url for url in listed if url not in corpus_names]
    if outside:
        raise ValueError(f"{corpus_path} names URLs outside the launcher corpus: {outside}")
    round_names = dict(zip(listed, report_names(listed, pinned_collision_names(source)), strict=True))
    shards = [p for p in root.glob("shard-S*") if p.is_dir()]
    if not shards or any(not re.fullmatch(r"shard-S[1-9][0-9]*", p.name) for p in shards):
        raise ValueError(f"no shard folders, or an unexpected one, in {root}")
    launches: set[tuple[str, str]] = set()
    seen: dict[str, str] = {}
    markers: dict[str, str] = {}
    mixed_outcomes: dict[str, str] = {}
    attempts: set[str] = set()
    formats: Counter[bool] = Counter()
    for shard in sorted(shards, key=lambda p: int(p.name[7:])):
        launch_path = shard / "_LAUNCH"
        if not launch_path.is_file():
            raise ValueError(f"{shard} has no _LAUNCH (not a finished round)")
        launch_text = _read(launch_path, files).decode()
        launch = dict(_key_values(launch_text))
        if (not launch_text.startswith("LAUNCH ") or launch.get("shard") != shard.name[6:]
                or not re.fullmatch(r"[0-9a-f]{40}", launch.get("engine", ""))
                or not launch.get("attempt") or not launch.get("round") or not launch.get("map")
                or not re.fullmatch(r"[1-9][0-9]*", launch.get("expected", ""))):
            raise ValueError(f"incomplete or foreign launch record: {launch_path}")
        launches.add((launch["round"], launch["engine"]))
        terminal = [name for name in TERMINAL_MARKERS if (shard / name).is_file()]
        if len(terminal) != 1:
            raise ValueError(f"{shard} holds terminal markers {terminal}, not exactly one of "
                             f"{list(TERMINAL_MARKERS)} (not a finished round)")
        if not ATTEMPT_TIME.fullmatch(launch["attempt"]):
            raise ValueError(f"{launch_path}: attempt {launch['attempt']!r} is not the launcher's "
                             "<UTC>-<pid> form, so the round cannot be ordered")
        attempts.add(launch["attempt"])
        status_path = shard / "repo_status.json"
        no_clones = False
        if terminal[0] == MIXED_MARKER:
            repo_list = _read(shard / "repos.txt", files).decode().splitlines()
            try:
                expected_names = [round_names[url] for url in repo_list]
            except KeyError as exc:
                raise ValueError(f"{shard / MIXED_MARKER}: URL outside {corpus_path}: {exc}") from exc
            marker, status, shas = read_mixed_shard(shard, launch, repo_list, expected_names, files)
            mixed_outcomes.update({row["name"]: row["outcome"] for row in marker["repos"]})
            value = launch.get("repo_pins_sha256", "none")
            if value != "none":
                pin_path = root / "_repo_pins.txt"
                try:
                    raw_pins = _read(pin_path, files)
                    pins = dict(line.split() for line in raw_pins.decode().splitlines())
                except (OSError, ValueError) as exc:
                    raise ValueError(f"{pin_path}: missing or malformed repository pins: {exc}") from exc
                if hashlib.sha256(raw_pins).hexdigest() != value or any(pins.get(name) != sha for name, sha in shas.items()):
                    raise ValueError(f"{pin_path}: SHA or clone pins differ from the launch")
            formats[True] += 1
        else:
            message, versioned = terminal_marker_message(_read(shard / terminal[0], files).decode(),
                                                         shard / terminal[0])
            formats[versioned] += 1
            if not marker_names_launch(message, launch["attempt"], launch["engine"], launch["map"]):
                raise ValueError(f"{shard / terminal[0]} belongs to another launch than {launch_path} "
                                 "(its attempt, engine or map)")
            if not status_path.is_file():
                raise ValueError(f"{shard} has no repo_status.json")
            status = json_object(_read(status_path, files), status_path)
            no_clones = terminal[0] == "_FAILED" and dict(_key_values(message)).get("reason") == "no_repositories_cloned"
        records = status.get("repos")
        if (status.get("schema_version") != REPO_STATUS_SCHEMA or not isinstance(records, list)
                or len(records) != int(launch["expected"])
                or any(status.get(key) != launch[key] for key in ("round", "engine", "attempt"))):
            raise ValueError(f"{status_path} does not match {launch_path}")
        if not all(isinstance(record, dict) for record in records):
            raise ValueError(f"{status_path}: repository status must be an object")
        if no_clones:
            path = shard / f"attempt-{launch['attempt']}-failed" / "repo_shas.json"
            try:
                shas = repository_shas(_read(path, files), path)
            except OSError as exc:
                raise ValueError(f"{path}: missing empty clone-failure SHA object") from exc
            if shas or any(row.get("status") != "CLONE_FAILED" or row.get("scanned") is not False
                           for row in records):
                raise ValueError(f"{path}: expected an empty SHA object and only CLONE_FAILED rows")
        shard_urls = []
        for record in records:
            url, name = record.get("url"), record.get("name")
            if url not in round_names or name != round_names[url]:
                raise ValueError(f"{status_path}: {name!r} {url!r} is not a repository of {corpus_path} "
                                 "under its report name")
            if url in seen:
                raise ValueError(f"{url} has a status in both {seen[url]} and {shard.name}")
            seen[url] = shard.name
            shard_urls.append(url)
        conflicts = report_path_conflicts([round_names[url] for url in shard_urls])
        if conflicts:
            raise ValueError(f"{status_path}: conflicting report paths: {conflicts}")
        listing = shard / "repos.txt"
        if listing.is_file() and [line for line in _read(listing, files).decode().splitlines() if line] != shard_urls:
            raise ValueError(f"{listing} differs from {status_path}")
        markers[shard.name] = terminal[0]
    if len(launches) != 1:
        raise ValueError(f"shards of {root} disagree on round or engine: {sorted(launches)}")
    ((round_id, engine),) = launches
    if round_id != root.name:
        raise ValueError(f"folder {root} holds round {round_id}")
    missing = [url for url in listed if url not in seen]
    if missing:
        raise ValueError(f"repositories of {corpus_path} without a status: {missing}")
    manifest_path = root / "ROUND_MANIFEST.json"
    if manifest_path.is_file():
        candidate = json.loads(_read(manifest_path, files)).get("integration_completeness", {}).get("candidate")
        if candidate not in (None, engine):
            raise ValueError(f"{manifest_path} names candidate {candidate}, the launch records {engine}")
    if expected_engine is not None and expected_engine.lower() != engine:
        raise ValueError(f"partial round {round_id} scanned engine {engine}, not the expected {expected_engine}")
    measured = attempt_results(root, files)
    launched_at = min(ATTEMPT_TIME.fullmatch(a)[1] for a in attempts)
    records_out = {}
    for url in listed:
        name = round_names[url]
        entry = measured[name]
        outcome = mixed_outcomes.get(name)
        use_timing = outcome != "unavailable" and (outcome != "held" or USE_HELD_TIMING)
        if outcome in ("published", "held") and entry["kind"] != "completed":
            raise ValueError(f"{entry['source']}: {outcome} repository lacks an owned completed scan duration")
        if outcome == "unavailable" and entry["kind"] != "not_reached":
            raise ValueError(f"{entry['source']}: unavailable repository has a scan receipt")
        records_out[corpus_names[url]] = {
            "status": entry["raw_status"], "kind": PARTIAL_KINDS[entry["kind"]] if use_timing else "not_run",
            "seconds": entry["seconds"] if use_timing else None, "wrapper_seconds": None, "source": entry["source"],
            **({"outcome": outcome, "timing_used": use_timing} if outcome else {}),
            "reading": entry["reading"], "origin": "partial_round", "round": round_id,
            "launched_at": launched_at, "shard_marker": markers[entry["shard"]],
            **({"ignored_heartbeat": entry["ignored_heartbeat"]} if "ignored_heartbeat" in entry else {})}
    # A run that started and left no time at all is a failure without seconds
    # (flagged started_not_completed); the reader names it.
    without_time = [name for name, record in records_out.items()
                    if record["kind"] == "failed" and record["seconds"] is None]
    return {"path": str(root.resolve()), "round": round_id, "engine": engine,
            "launched_at": launched_at,
            "attempts": sorted(attempts),
            "corpus_sha256": hashlib.sha256(raw_corpus).hexdigest(), "repositories": len(listed),
            "shards": len(shards), "markers": dict(sorted(Counter(markers.values()).items())),
            "markers_versioned": formats[True], "markers_plain": formats[False],
            "kinds": dict(sorted(Counter(r["kind"] for r in records_out.values()).items())),
            "started_without_time": without_time, "files_read": files_listing(root, files),
            "records": records_out}


def order_partial_rounds(partials: list[dict]) -> list[dict]:
    """Oldest launch first, by each round's own launch record (the earliest
    attempt of its shards), whatever the command-line order. The same folder
    twice, or two rounds sharing a round id or an attempt, refuses."""
    for i, one in enumerate(partials):
        for other in partials[i + 1:]:
            if one["path"] == other["path"] or one["round"] == other["round"] \
                    or set(one["attempts"]) & set(other["attempts"]):
                raise ValueError(f"partial rounds {one['path']} and {other['path']} share a launch identity "
                                 f"(round {one['round']}/{other['round']}, attempts "
                                 f"{sorted(set(one['attempts']) & set(other['attempts']))})")
    return sorted(partials, key=lambda p: (p["launched_at"], p["attempts"][0]))


def _policy(policy: dict) -> dict:
    if policy.get("schema_version") != MEASURED_POLICY_SCHEMA:
        raise ValueError("measured policy has an unexpected schema_version")
    for key in ("plan_limit_seconds", "scan_timeout_seconds", "doubt_threshold_seconds",
                "instance_floor_minutes", "observed_spot_usd_per_hour", "instance_margin",
                "near_limit_fraction"):
        positive(policy.get(key))
    for key in ("timeout_kill_after_seconds", "attempt_excess_cap_seconds", "first_step_max_instances"):
        if isinstance(policy.get(key), bool) or not isinstance(policy.get(key), int) or policy[key] < 0:
            raise ValueError(f"measured policy {key} must be a nonnegative integer")
    if policy["first_step_max_instances"] < 1:
        raise ValueError("measured policy first_step_max_instances must be at least 1")
    for key in ("attempt_excess_cap_basis", "first_step_max_instances_basis"):
        if not isinstance(policy.get(key), str) or not policy[key]:
            raise ValueError(f"measured policy needs {key}")
    fill = policy.get("step1_fill_with_never_reached", False)
    if not isinstance(fill, bool) or (fill and not (isinstance(policy.get("step1_fill_basis"), str)
                                                     and policy["step1_fill_basis"])):
        raise ValueError("measured policy step1_fill_with_never_reached must be true or false, "
                         "and true needs step1_fill_basis")
    if policy["plan_limit_seconds"] > policy["scan_timeout_seconds"]:
        raise ValueError("plan limit above the scan timeout")
    for change in policy.get("later_engine_changes", []):
        if not change.get("id") or not change.get("languages") or not change.get("note"):
            raise ValueError("a later engine change needs an id, languages and a note")
    price = policy.get("volume_price")
    if not isinstance(price, dict) or not isinstance(price.get("basis"), str) or not price["basis"]:
        raise ValueError("measured policy needs volume_price with a stated basis")
    for key in ("usd_per_gb_month", "hours_per_month"):
        positive(price.get(key))
    for key in ("included_iops", "usd_per_iops_month", "included_throughput_mb_s", "usd_per_mb_s_month"):
        value = price.get(key)
        if isinstance(value, bool) or not isinstance(value, (int, float)) or not math.isfinite(value) \
                or value < 0:
            raise ValueError(f"measured policy volume_price {key} must be a nonnegative number")
    extras = policy.get("step1_extra_repositories", [])
    if not isinstance(extras, list) or any(
            not isinstance(e, dict) or not isinstance(e.get("repo"), str) or not e["repo"]
            or not isinstance(e.get("reason"), str) or not e["reason"] for e in extras):
        raise ValueError("each step-1 extra repository needs a repo name and a reason")
    if len({e["repo"] for e in extras}) != len(extras):
        raise ValueError("a step-1 extra repository is listed twice")
    return policy


def lpt_shards(weights: list[int], shards: int, names: list[str] | None = None) -> list[list[int]]:
    """The launcher's LPT pack (heaviest first, index tie-break, lightest
    eligible shard, with empty shards first on a tie and then lowest index)."""
    members: list[list[int]] = [[] for _ in range(shards)]
    used: list[set[str]] = [set() for _ in range(shards)]
    loads = [0] * shards
    for index in sorted(range(len(weights)), key=lambda i: (-weights[i], i)):
        paths = set(public_report_corpus.scan_artifact_names(names[index])) if names is not None else set()
        eligible = [j for j in range(shards) if used[j].isdisjoint(paths)]
        if not eligible:
            raise ValueError(f"cannot place {names[index]} without a report path collision")
        k = min(eligible, key=lambda j: (loads[j], bool(members[j]), j))
        members[k].append(index)
        loads[k] += weights[index]
        used[k].update(paths)
    return members


def _shard_limits(shards: list[dict], policy: dict, boot: int, upload: int) -> dict:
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


def _one_repo_limits(weights: list[int], policy: dict, boot: int, upload: int) -> dict:
    """Limits for instances that each scan one repository (step 1). The scan
    stops at the timeout plus the kill allowance, so that bound is the worst
    case; the margin rule (1.5 x a shard of several estimated weights) adds
    nothing beyond it and is not applied."""
    timeout, kill = policy["scan_timeout_seconds"], policy["timeout_kill_after_seconds"]
    heaviest = max(weights)
    check = math.ceil(heaviest / 60) + boot + upload
    timeout_rule = math.ceil((timeout + kill) / 60) + boot + upload
    minimum = max(check, timeout_rule, int(policy["instance_floor_minutes"]))
    return {"heaviest_shard_seconds": heaviest, "launcher_limits_check_minutes": check,
            "margin_rule_minutes": None,
            "margin_rule_note": "not applied: one repository per instance, stopped at the timeout plus the kill",
            "timeout_rule_minutes": timeout_rule,
            "floor_minutes": int(policy["instance_floor_minutes"]),
            "MG_INSTANCE_MAX_MINUTES_minimum": minimum,
            "MG_INSTANCE_MAX_MINUTES": math.ceil(minimum / 30) * 30,
            "MG_SCAN_TIMEOUT": timeout}


def _step_costs(hours: float, cap_hours: float, prices: dict, volume_rate: float) -> tuple[dict, dict]:
    """USD by instance price, the volume included; and the volume's part."""
    by_price = {label: {"expected": round(hours * (price + volume_rate), 2),
                        "every_instance_to_its_limit": round(cap_hours * (price + volume_rate), 2)}
                for label, price in prices.items()}
    return by_price, {"usd_per_instance_hour": round(volume_rate, 5),
                      "expected": round(hours * volume_rate, 2),
                      "every_instance_to_its_limit": round(cap_hours * volume_rate, 2)}


def scoped_fleet_plan(source: str, policy: dict, audit: dict, partial: dict | None = None, *,
                      stage1_health: dict[str, str] | None = None) -> dict:
    """Plan one fleet from audited historical times and, after step 1, its owned receipts."""
    from scripts.ec2 import fleet_assignment as fleet

    policy = _policy(policy)
    corpus, _, slots = launcher_inputs(source)
    pinned = pinned_collision_names(source)
    urls, names = fleet.audited_repos(audit, corpus, pinned, slots)
    timeout, limit = policy["scan_timeout_seconds"], policy["plan_limit_seconds"]
    old = [audit["repos"][url]["seconds"] for url in urls]
    first = [min(seconds, timeout) for seconds in old]
    step1_members = fleet.stage1_members(names, audit["singletons"], first, slots)
    step1_urls = [urls[group[0]] for group in step1_members]
    if fleet.report_names(step1_urls, pinned) != [names[group[0]] for group in step1_members]:
        raise ValueError("step 1 would change canonical report names")
    measurements = (partial or {}).get("records", {})
    stage1_names = [names[group[0]] for group in step1_members]
    if set(measurements) - set(stage1_names):
        raise ValueError("step 1 measurements contain repositories outside the accepted step-1 assignment")
    reserved = audit.get("stage2_reservations", audit["singletons"])
    split = "stage2_reservations" in audit
    if split and partial is not None:
        if (stage1_health is None or set(stage1_health) != set(stage1_names)
                or set(stage1_health.values()) - {"healthy", "reserved", "unhealthy", "unresolved", "unconfirmed"}):
            raise ValueError("Stage 1 health outcomes must cover the accepted assignment exactly")
        if any(name not in measurements for name in stage1_names if stage1_health[name] != "unconfirmed"):
            raise ValueError("confirmed Stage 1 health outcomes require checked records")
        measured_holds = [name for name in stage1_names if stage1_health[name] != "healthy"]
        reserved = list(dict.fromkeys([*(name for name in reserved if stage1_health.get(name) != "healthy"),
                                       *measured_holds]))
        fleet.validate_reservations(names, reserved, slots, "Stage 2 reservations", allow_empty=True)
        measurements = {name: record for name, record in measurements.items()
                        if stage1_health[name] != "unconfirmed"}
    rows = []
    for url, name, historical in zip(urls, names, old, strict=True):
        record = measurements.get(name, {})
        seconds = record.get("seconds")
        kind = record.get("kind")
        uncapped = historical
        basis = "audited history"
        if kind == "completed" and type(seconds) is int:
            uncapped, basis = seconds, "checked step 1 completed scan"
        elif kind == "lower_bound" and type(seconds) is int:
            uncapped, basis = max(seconds, historical), "larger of audited history and step 1 lower bound"
        rows.append({"repo": name, "url": url, "uncapped_seconds": uncapped, "weight_seconds": min(uncapped, timeout),
                     "time_class": kind or "historical", "weight_basis": basis, "step1_reading": record or None,
                     "flags": ["planned_over_limit"] if uncapped > limit else []})
    weights = [row["weight_seconds"] for row in rows]
    singles = fleet.singleton_indices(names, reserved)
    full = [[index] for index in singles]
    remaining = sorted(set(range(len(names))) - set(singles))
    if remaining:
        packed = lpt_shards([weights[i] for i in remaining], slots - len(singles), [names[i] for i in remaining])
        full.extend([remaining[i] for i in group] for group in packed)
    boot = int(launcher_constant(source, "BOOTSTRAP_RESERVE_MINUTES"))
    upload = int(launcher_constant(source, "UPLOAD_RESERVE_MINUTES"))
    volume = launcher_volume(source)
    rate = volume_usd_per_hour(volume, policy["volume_price"])
    prices = {"observed_spot": policy["observed_spot_usd_per_hour"],
              "launcher_spot": launcher_constant(source, "SPOT_HOURLY_USD")}

    def describe(members, seconds, step):
        shards = [{"shard": slot, "planned_seconds": sum(seconds[index] for index in group),
                   "repos": [{"name": names[i], "url": urls[i], "weight_seconds": seconds[i],
                              "flags": rows[i]["flags"]} for i in group]}
                  for slot, group in enumerate(members, 1)]
        limits = (_one_repo_limits([seconds[group[0]] for group in members], policy, boot, upload) if step == "1"
                  else _shard_limits(shards, policy, boot, upload))
        hours = sum(shard["planned_seconds"] / 3600 + boot / 60 for shard in shards)
        cap = len(shards) * limits["MG_INSTANCE_MAX_MINUTES"] / 60
        cost, ebs = _step_costs(hours, cap, prices, rate)
        return {"shards": shards, "repos": [row for shard in shards for row in shard["repos"]],
                "limits": limits, "cost_usd": cost, "volume_cost_usd": ebs,
                "expected_instance_hours": hours, "limit_instance_hours": cap}

    return {"schema_version": "metricguard.round_two_step_plan.v1",
            "weights_sha256": hashlib.sha256(" ".join(map(str, weights)).encode()).hexdigest(),
            "total_weight_seconds": sum(weights), "repos": rows, "audit": audit,
            "weights": {"1": first, "2": weights}, "members": {"1": step1_members, "2": full},
            "step1": describe(step1_members, first, "1"), "step2": describe(full, weights, "2"),
            "step1_measurements": len(measurements),
            **({"stage2_reservations": reserved, "stage1_health": stage1_health} if split else {})}


def measured_generate(source: str, baseline: dict, attempt: dict, boxes: list[dict],
                      policy: dict, acknowledged: dict[str, str] | None = None) -> dict:
    """boxes: near-final runs, oldest first (box_results, then the records of
    partial_round_results). acknowledged: repository -> reason for an excess
    above the policy cap (--acknowledge-excess)."""
    policy = _policy(policy)
    acknowledged = dict(acknowledged or {})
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
    extras = {e["repo"]: e["reason"] for e in policy.get("step1_extra_repositories", [])}
    if set(extras) - set(names):
        raise ValueError(f"step-1 extra repositories outside the launcher: {sorted(set(extras) - set(names))}")
    if set(acknowledged) - set(names):
        raise ValueError("--acknowledge-excess names repositories outside the launcher: "
                         f"{sorted(set(acknowledged) - set(names))}")
    if any(not isinstance(reason, str) or not reason.strip() for reason in acknowledged.values()):
        raise ValueError("--acknowledge-excess needs a non-empty reason for each repository")
    boot = int(launcher_constant(source, "BOOTSTRAP_RESERVE_MINUTES"))
    upload = int(launcher_constant(source, "UPLOAD_RESERVE_MINUTES"))
    prices = {"observed_spot": float(policy["observed_spot_usd_per_hour"]),
              "launcher_spot_estimate": launcher_constant(source, "SPOT_HOURLY_USD"),
              "on_demand_ceiling": launcher_constant(source, "ONDEMAND_HOURLY_USD")}
    volume = launcher_volume(source)
    volume_rate = volume_usd_per_hour(volume, policy["volume_price"])
    limit, timeout = policy["plan_limit_seconds"], policy["scan_timeout_seconds"]
    # The newest near-final run that ran a repository speaks for it. A partial
    # round comes after every box (a box file carries no time): each box run
    # it overrides is named (review N6).
    near: dict[str, dict] = {}
    overrides = []
    for box in boxes:
        for name, record in box.items():
            if record["kind"] != "not_run":
                previous = near.get(name)
                if previous and previous.get("origin") == "box" and record.get("origin") == "partial_round":
                    overrides.append({
                        "repo": name,
                        "box": {k: previous[k] for k in ("status", "kind", "seconds", "source")},
                        "partial_round": {k: record.get(k) for k in ("round", "launched_at", "status", "kind",
                                                                     "seconds", "source")}})
                near[name] = record
    box_seen = {name: record for box in boxes for name, record in box.items()}
    classes = {name: lang_class(baseline[name]["languages"]) for name in names}
    # (ratio, repository, record source) per class, over EVERY completed
    # near-final record (every box, every partial round), not only each
    # repository's newest: a newer failed run must not drop an older completed
    # ratio and so lower other repositories' estimates (review N2). An
    # estimate names the repository and the record its ratio comes from.
    ratios: dict[str, list[tuple[float, str, str]]] = {}
    for box in boxes:
        for name, record in box.items():
            if record["kind"] == "completed":
                ratios.setdefault(classes[name], []).append(
                    (record["seconds"] / baseline[name]["baseline_wall_seconds"], name, record["source"]))
    pairs = []
    for name, record in near.items():
        if record["kind"] == "completed" and attempt[name]["kind"] == "completed":
            pairs.append({"repo": name, "excess_seconds": record["seconds"] - attempt[name]["seconds"],
                          "newer_seconds": record["seconds"], "newer_source": record["source"],
                          "attempt_seconds": attempt[name]["seconds"],
                          "attempt_source": attempt[name]["source"]})
    if not ratios:
        raise ValueError("no completed near-final measurement")
    every = max(r for v in ratios.values() for r in v)
    class_ratio = {c: max(v) for c, v in ratios.items()}

    def estimate_ratio(cls: str) -> dict:
        (value, setter, record), scope = ((class_ratio[cls], "class") if cls in class_ratio
                                          else (every, "all_classes"))
        if value < 1.0:
            return {"ratio": 1.0, "scope": "floor", "set_by": None, "set_by_source": None,
                    "measured_ratio": value}
        return {"ratio": value, "scope": scope, "set_by": setter, "set_by_source": record}
    # The margin is a small allowance for fixed overheads, capped by policy.
    # An excess above the cap is a regression of that repository: it refuses
    # unless acknowledged, and an acknowledged one stays out of the margin.
    excess_cap = policy["attempt_excess_cap_seconds"]
    over = sorted((p for p in pairs if p["excess_seconds"] > excess_cap),
                  key=lambda p: (-p["excess_seconds"], p["repo"]))
    unacknowledged = [p for p in over if p["repo"] not in acknowledged]
    if unacknowledged:
        raise ValueError(
            f"attempt excess above the cap ({excess_cap} s): " + "; ".join(
                f"{p['repo']} newer {p['newer_seconds']} s ({p['newer_source']}) against attempt "
                f"{p['attempt_seconds']} s ({p['attempt_source']}), excess {p['excess_seconds']} s"
                for p in unacknowledged)
            + ". Investigate, or acknowledge each with --acknowledge-excess <repo> <reason>")
    stray = sorted(set(acknowledged) - {p["repo"] for p in over})
    if stray:
        raise ValueError(f"--acknowledge-excess for repositories without an excess above the cap "
                         f"({excess_cap} s): {stray}")
    counted = [p for p in pairs if p["repo"] not in acknowledged]
    margin_from = max(counted, key=lambda p: (p["excess_seconds"], p["repo"]), default=None)
    attempt_excess = max(0, margin_from["excess_seconds"]) if margin_from else 0
    rows = []
    for index, (url, name) in enumerate(zip(urls, names, strict=True)):
        base, att, box = baseline[name], attempt[name], near.get(name)
        r1057 = base["baseline_wall_seconds"]
        estimate = estimate_ratio(classes[name])
        ratio = estimate["ratio"]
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
        # Every run on the attempt's engine or later: the attempt, each box,
        # each partial round (not only the newest one).
        runs = [rec for rec in (att, *(b.get(name) for b in boxes)) if rec]
        timed = [(rec["seconds"], rec["source"]) for rec in runs
                 if rec["kind"] in ("completed", "lower_bound", "failed") and rec["seconds"]]
        recent_max = max(timed, key=lambda reading: reading[0], default=(None, ""))
        flags = []
        if uncapped > limit:
            flags.append("planned_over_limit")
        if recent_max[0] is not None and recent_max[0] > limit:
            flags.append("measured_over_limit")
        if not any(rec["kind"] == "completed" for rec in runs):
            # A run that started (failed, timed out, cut, or still running
            # without a time) is doubt; no run at all is only an estimate.
            started = any(rec["kind"] in ("lower_bound", "failed", "no_result") for rec in runs)
            flags.append("started_not_completed" if started else "never_reached")
        if box and box["kind"] != "completed":
            flags.append("newest_run_incomplete")
        if time_class != "near_final" and weight >= policy["doubt_threshold_seconds"]:
            flags.append("heavy_without_newest_time")
        if time_class == "near_final" and weight >= policy["near_limit_fraction"] * limit:
            flags.append("newest_time_near_limit")
        step1_reasons = [*(f for f in flags if f not in INFORMATIONAL_FLAGS),
                         *([f"extra: {extras[name]}"] if name in extras else [])]
        languages = base["languages"]
        changes = [
            f"{c['id']}(" + ",".join(f"{lang}:{languages[lang]}" for lang in c["languages"]
                                     if languages.get(lang)) + ")"
            for c in policy.get("later_engine_changes", [])
            if any(languages.get(lang) for lang in c["languages"])
        ]
        seen = near.get(name) or box_seen.get(name)
        rows.append({
            "index": index, "repo": name, "url": url, "lang_class": classes[name],
            "rows": base["rows"], "languages": languages, "later_changes": changes,
            "round1057_seconds": r1057, "round1057_source": f"{base['log']}:{base.get('log_line', '')}",
            "attempt": {**{k: att[k] for k in ("shard", "raw_status", "kind", "seconds", "exit_code", "source")},
                        "reading": att.get("reading"),
                        **{k: att[k] for k in ("ignored_heartbeat",) if k in att}},
            "box": seen and {**{k: seen[k] for k in ("status", "kind", "seconds", "wrapper_seconds", "source",
                                                     "origin")},
                             **{k: seen[k] for k in ("reading", "round", "ignored_heartbeat") if k in seen}},
            "recent_max_seconds": recent_max[0], "recent_max_source": recent_max[1],
            "time_class": time_class, "weight_basis": basis, "uncapped_seconds": uncapped,
            "weight_seconds": weight, "capped_at_scan_timeout": uncapped > timeout,
            "flags": flags, "step1": bool(step1_reasons), "step1_reasons": step1_reasons,
            # What an estimate rests on: the ratio and the run that set it.
            "estimate": time_class == "unmeasured" and {
                "lang_class": classes[name], "round1057_seconds": r1057,
                "ratio": round(ratio, 3), "ratio_scope": estimate["scope"], "ratio_set_by": estimate["set_by"],
                "ratio_set_by_source": estimate["set_by_source"],
                "estimate_seconds": math.ceil(r1057 * ratio), "weight_rests_on": basis} or None,
        })
    weights = [r["weight_seconds"] for r in rows]

    def describe(members: list[list[int]]) -> list[dict]:
        return [{"shard": k + 1, "planned_seconds": sum(weights[i] for i in group),
                 "planned_minutes": sum(weights[i] for i in group) // 60,
                 "repos": [{"name": rows[i]["repo"], "url": rows[i]["url"], "weight_seconds": weights[i],
                            "time_class": rows[i]["time_class"], "flags": rows[i]["flags"]}
                           for i in group]}
                for k, group in enumerate(members)]

    # Step 2: one ordinary launch of the launcher's plain LPT plan.
    launcher_plan = describe(lpt_shards(weights, shard_count, [r["repo"] for r in rows]))
    limits2 = _shard_limits(launcher_plan, policy, boot, upload)
    hours2 = sum(s["planned_seconds"] / 3600 + boot / 60 for s in launcher_plan)
    cap2 = len(launcher_plan) * limits2["MG_INSTANCE_MAX_MINUTES"] / 60
    cost2, volume2 = _step_costs(hours2, cap2, prices, volume_rate)
    # Step 1: every flagged repository plus the policy's extras; then, while
    # there is room under the cap, never-reached repositories, heaviest
    # estimate first. The list is written heaviest first, one per instance
    # (MG_REPOS_FILE with MG_NUM_SHARDS = its count). The cap refuses only the
    # writing of the list (step1_repos_file), never a regeneration.
    by_weight = sorted(rows, key=lambda r: (-r["weight_seconds"], r["index"]))
    step1_cap = policy["first_step_max_instances"]
    selected = [r for r in by_weight if r["step1"]]
    fill = []
    if policy.get("step1_fill_with_never_reached"):
        room = max(0, step1_cap - len(selected))
        fill = [r for r in by_weight if "never_reached" in r["flags"] and not r["step1"]][:room]
        for r in fill:
            r["step1"] = True
            r["step1_reasons"] = ["never_reached: measured while step 1 has room"]
    first = [r for r in by_weight if r["step1"]]
    left_unmeasured = [{"name": r["repo"], "weight_seconds": r["weight_seconds"],
                        "round1057_seconds": r["round1057_seconds"]}
                       for r in by_weight if "never_reached" in r["flags"] and not r["step1"]]
    limits1 = _one_repo_limits([r["weight_seconds"] for r in first], policy, boot, upload) if first else None
    hours1 = sum(r["weight_seconds"] / 3600 + boot / 60 for r in first)
    cap1 = len(first) * limits1["MG_INSTANCE_MAX_MINUTES"] / 60 if limits1 else 0
    cost1, volume1 = _step_costs(hours1, cap1, prices, volume_rate)
    steps = {
        "1": {"how": "MG_REPOS_FILE=<this list, heaviest first> MG_NUM_SHARDS=<its length>, its own round id: "
                     "the launcher's contiguous split by count puts one repository on each instance",
              "instances": len(first), "max_instances": step1_cap,
              "over_cap_by": max(0, len(first) - step1_cap),
              "selected_by_flags_or_extras": len(selected), "filled_never_reached": [r["repo"] for r in fill],
              "never_reached_left_unmeasured": left_unmeasured,
              "repos": [{"name": r["repo"], "url": r["url"], "weight_seconds": r["weight_seconds"],
                         "time_class": r["time_class"], "reasons": r["step1_reasons"]} for r in first],
              "planned_hours": sum(r["weight_seconds"] for r in first) / 3600, "limits": limits1,
              "expected_instance_hours": hours1, "limit_instance_hours": cap1,
              "cost_usd": cost1, "volume_cost_usd": volume1},
        "2": {"how": "one ordinary launch of the whole corpus (no MG_REPOS_FILE, no MG_NUM_SHARDS): "
                     "the launcher's plain LPT plan, launcher_lpt_plan",
              "instances": len(launcher_plan), "shards": [s["shard"] for s in launcher_plan],
              "planned_hours": sum(s["planned_seconds"] for s in launcher_plan) / 3600, "limits": limits2,
              "expected_instance_hours": hours2, "limit_instance_hours": cap2,
              "cost_usd": cost2, "volume_cost_usd": volume2},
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
            c: {"n": len(v), "min": round(min(v)[0], 3), "max": round(max(v)[0], 3),
                "chosen": round(max(class_ratio[c][0], 1.0), 3), "set_by": class_ratio[c][1],
                "set_by_source": class_ratio[c][2]}
            for c, v in sorted(ratios.items())},
        "class_ratio_records": "every completed near-final record (each box, each partial round)",
        "all_classes_ratio": round(max(every[0], 1.0), 3), "all_classes_ratio_set_by": every[1],
        "all_classes_ratio_set_by_source": every[2],
        "estimates": [{"repo": r["repo"], "weight_seconds": r["weight_seconds"], **r["estimate"]}
                      for r in rows if r["estimate"]],
        "no_completed_time_planned_over_limit": [
            r["repo"] for r in rows if "planned_over_limit" in r["flags"]
            and {"started_not_completed", "never_reached"} & set(r["flags"])],
        # Every repository the step-2 plan holds on an estimate: no completed
        # time on the attempt, a box or a partial round (time class unmeasured).
        "estimated_in_step2": [
            {"repo": r["repo"], "weight_seconds": r["weight_seconds"], "weight_basis": r["weight_basis"],
             "never_reached": "never_reached" in r["flags"]}
            for r in sorted(rows, key=lambda r: (-r["weight_seconds"], r["index"])) if r["time_class"] == "unmeasured"],
        "partial_round_overrides_box": overrides,
        "attempt_excess_seconds": attempt_excess,
        "attempt_excess": {
            "cap_seconds": excess_cap, "margin_seconds": attempt_excess, "margin_from": margin_from,
            "pairs_counted": len(counted),
            "acknowledged": [{**p, "reason": acknowledged[p["repo"]]} for p in over]},
        "unscaled_policy": "slower-engine times are used unscaled (plus the excess); see the scaled variant",
        "scaled_variant": {"ratio": scale, "applies_to": "slower_engine_upper_bound rows of at least 1,000 s",
                           "basis": "largest near-final/attempt ratio over completed pairs of at least 1,000 s",
                           "total_weight_seconds": scaled_total},
        "counts": dict(Counter(r["time_class"] for r in rows)),
        "flag_rules": FLAG_RULES, "informational_flags": sorted(INFORMATIONAL_FLAGS),
        "flag_counts": dict(sorted(Counter(f for r in rows for f in r["flags"]).items())),
        "flagged": [r["repo"] for r in sorted(rows, key=lambda r: (-r["weight_seconds"], r["index"]))
                    if set(r["flags"]) - INFORMATIONAL_FLAGS],
        "never_reached": [r["repo"] for r in sorted(rows, key=lambda r: (-r["weight_seconds"], r["index"]))
                          if "never_reached" in r["flags"]],
        "step1": [r["name"] for r in steps["1"]["repos"]],
        "reserves_minutes": {"bootstrap": boot, "upload": upload},
        "prices_usd_per_hour": prices,
        "volume": {**volume, "usd_per_instance_hour": round(volume_rate, 5),
                   "price_basis": policy["volume_price"]["basis"]},
        "launcher_lpt_plan": launcher_plan, "steps": steps,
        "repos": rows,
    }


TIMES_COLUMNS = (
    "index", "repo", "lang_class", "r1057_rows", "rust_rows", "ts_js_rows", "csharp_rows",
    "r1057_s", "r1057_source", "attempt_shard", "attempt_status", "attempt_kind", "attempt_s",
    "attempt_source", "newest_run_origin", "newest_run_status", "newest_run_s", "newest_run_wrapper_s",
    "newest_run_source", "recent_max_s", "recent_max_source", "later_changes",
    "time_class", "weight_s", "weight_basis", "uncapped_s", "capped_at_scan_timeout", "flags",
    "step1", "step1_reasons", "plan_shard", "estimate_ratio", "estimate_ratio_set_by",
)


def times_tsv(manifest: dict) -> str:
    where = {r["name"]: s["shard"] for s in manifest["launcher_lpt_plan"] for r in s["repos"]}
    out = ["\t".join(TIMES_COLUMNS)]
    for r in manifest["repos"]:
        langs, att, box = r["languages"], r["attempt"], r["box"] or {}
        values = [
            r["index"], r["repo"], r["lang_class"], r["rows"], langs.get("rust", 0),
            langs.get("typescript", 0) + langs.get("javascript", 0), langs.get("csharp", 0),
            r["round1057_seconds"], r["round1057_source"], att["shard"], att["raw_status"], att["kind"],
            att["seconds"] if att["seconds"] is not None else "", att["source"],
            box.get("origin", ""), box.get("status", ""), box.get("seconds") or "",
            box.get("wrapper_seconds") or "", box.get("source", ""),
            r["recent_max_seconds"] if r["recent_max_seconds"] is not None else "", r["recent_max_source"],
            ";".join(r["later_changes"]), r["time_class"], r["weight_seconds"],
            r["weight_basis"], r["uncapped_seconds"], int(r["capped_at_scan_timeout"]),
            ";".join(r["flags"]), int(r["step1"]), ";".join(r["step1_reasons"]), where[r["repo"]],
            r["estimate"]["ratio"] if r["estimate"] else "",
            (r["estimate"]["ratio_set_by"] or r["estimate"]["ratio_scope"]) if r["estimate"] else "",
        ]
        out.append("\t".join(str(v) for v in values))
    return "\n".join(out) + "\n"


def plan_json(manifest: dict) -> dict:
    return {
        "schema_version": "metricguard.round_two_step_plan.v1",
        "weights_sha256": manifest["weights_sha256"],
        "launcher": "open_ec2_active_findings_scan.sh starts one plan per launch: step 1 through its "
                    "MG_REPOS_FILE path under its own round id, step 2 as one ordinary launch (the plain "
                    "LPT plan below); there is no wave feature",
        "step1": manifest["steps"]["1"],
        "step2": {**manifest["steps"]["2"], "shards": manifest["launcher_lpt_plan"]},
        "volume": manifest["volume"],
        "partial_rounds": [{k: p[k] for k in ("path", "round", "engine", "corpus_sha256")}
                           for p in manifest.get("inputs", {}).get("partial_rounds", [])],
    }


def step1_repos_file(manifest: dict) -> str:
    """Step 1's MG_REPOS_FILE: the exact corpus URLs, heaviest first, one per
    line, newline-terminated, nothing else. The launcher keeps every line that
    starts with https:// whole, so this text equals the round's _corpus.txt."""
    step1 = manifest["steps"]["1"]
    urls = [r["url"] for r in step1["repos"]]
    if not urls:
        raise ValueError("step 1 has no repository")
    if step1.get("over_cap_by"):
        raise ValueError(f"step 1 would have {step1['instances']} instances, {step1['over_cap_by']} over "
                         f"first_step_max_instances={step1['max_instances']}; the list is not written")
    if any(not re.fullmatch(r"https://github\.com/[^\s]+\.git", url) for url in urls):
        raise ValueError("a step-1 URL is not a plain corpus URL")
    return "".join(f"{url}\n" for url in urls)


def summary_lines(manifest: dict) -> list[str]:
    """The end-of-run summary (after the table on stdout)."""
    step1 = manifest["steps"]["1"]
    limit = manifest["policy"]["plan_limit_seconds"]
    over = f", OVER the cap by {step1['over_cap_by']} (the list is not written)" if step1["over_cap_by"] else ""
    partials = manifest.get("inputs", {}).get("partial_rounds", [])
    lines = [f"# sum {manifest['total_weight_seconds']} s; flagged {len(manifest['flagged'])}; "
             f"never reached {len(manifest['never_reached'])}; step 1 {step1['instances']} of at most "
             f"{step1['max_instances']}{over}; margin {manifest['attempt_excess_seconds']} s",
             f"# no completed time on a recent engine and planned over {limit} s: "
             + (", ".join(manifest["no_completed_time_planned_over_limit"]) or "none")]
    if partials:
        # After step 1 the recomputed step-1 list is not launched: name what
        # step 2 holds on an estimate instead (review N4).
        lines.append("# entering step 2 on an estimate (no completed time on any engine): " + (", ".join(
            f"{e['repo']} {e['weight_seconds']} s ({e['weight_basis']}"
            + (", never reached" if e["never_reached"] else "") + ")"
            for e in manifest["estimated_in_step2"]) or "none"))
    else:
        lines.append("# never reached and left out of step 1: "
                     + (", ".join(r["name"] for r in step1["never_reached_left_unmeasured"]) or "none"))
    for partial in partials:
        lines.append(f"# partial round {partial['round']} (engine {partial['engine']}, launched "
                     f"{partial['launched_at']}): {partial['kinds']}; started without any time: "
                     + (", ".join(partial["started_without_time"]) or "none"))
    for item in manifest.get("partial_round_overrides_box", []):
        box, newer = item["box"], item["partial_round"]
        lines.append(f"# partial round {newer['round']} (launched {newer['launched_at']}) overrides the box run of "
                     f"{item['repo']}: box {box['status']} {box['seconds']} s -> {newer['kind']} {newer['seconds']} s "
                     "(a box file carries no time; every partial round is taken as newer)")
    return lines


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
    parser.add_argument("--partial-round", type=Path, action="append", default=[],
                        help="measured mode: a finished round folder that covered some repositories "
                             "(MG_REPOS_FILE, e.g. step 1); repeatable in any order: partial rounds are "
                             "ordered by their own _LAUNCH times, and all of them come after every "
                             "--box-timing (a box file carries no time), so a partial round overrides a "
                             "box run of the same repository and the summary names each such override")
    parser.add_argument("--partial-round-engine",
                        help="measured mode: refuse a --partial-round whose launch record names another "
                             "engine commit (full 40-hex SHA)")
    parser.add_argument("--acknowledge-excess", nargs=2, action="append", default=[],
                        metavar=("REPO", "REASON"),
                        help="measured mode: accept REPO's newer run exceeding its attempt time by more "
                             "than attempt_excess_cap_seconds, for the stated REASON (recorded verbatim); "
                             "REPO is left out of the margin")
    parser.add_argument("--times-tsv", type=Path, help="measured mode: per-repository time table")
    parser.add_argument("--plan-json", type=Path, help="measured mode: step 1 and step 2 (the plain plan)")
    parser.add_argument("--step1-repos", type=Path,
                        help="measured mode: step 1's MG_REPOS_FILE (corpus URLs, heaviest first); for the "
                             "run before step 1 only: after step 1 the recomputed list is not launched")
    parser.add_argument("--manifest", type=Path, required=True)
    parser.add_argument("--write-launcher", action="store_true")
    args = parser.parse_args()
    measured = args.measured_policy is not None
    if measured and (args.cost_file or args.pins_file or not args.attempt or not args.box_timing):
        parser.error("--measured-policy needs --attempt and --box-timing, and no --cost-file/--pins-file")
    if not measured and (args.cost_file is None or args.attempt or args.box_timing or args.partial_round
                         or args.partial_round_engine or args.times_tsv or args.plan_json
                         or args.step1_repos or args.acknowledge_excess):
        parser.error("cost mode needs --cost-file and takes no measured-mode option")
    acknowledged: dict[str, str] = {}
    for repo, reason in args.acknowledge_excess:
        if repo in acknowledged or not reason.strip():
            parser.error("--acknowledge-excess takes each repository once, with a non-empty reason")
        acknowledged[repo] = reason
    if args.partial_round and args.partial_round_engine is None:
        parser.error("--partial-round needs --partial-round-engine <the full SHA the round ran>")
    if args.partial_round_engine is not None and (
            not args.partial_round or not re.fullmatch(r"[0-9a-fA-F]{40}", args.partial_round_engine)):
        parser.error("--partial-round-engine needs --partial-round and a full 40-hex commit")
    source = args.launcher.read_text()
    try:
        if measured:
            partials = order_partial_rounds([partial_round_results(path, source, args.partial_round_engine)
                                             for path in args.partial_round])
            boxes = [box_results(path) for path in args.box_timing] + [p["records"] for p in partials]
            round_files: dict[str, dict[str, str]] = {}
            attempt_files: dict[str, str] = {}
            manifest = measured_generate(
                source, baseline_reports(args.round, round_files), attempt_results(args.attempt, attempt_files),
                boxes, json.loads(args.measured_policy.read_text()), acknowledged)
            # Review N12: what the table was made from, file by file. The
            # launcher's digest leaves out its own weight table (an output).
            without_table = re.sub(r"^REPO_WEIGHTS_SEC=\(\n.*?^\)", "REPO_WEIGHTS_SEC=()", source,
                                   count=1, flags=re.M | re.S)
            manifest["inputs"] = {
                "policy": str(args.measured_policy), "policy_sha256": digest(args.measured_policy),
                "rounds": [str(p) for p in args.round], "attempt": str(args.attempt),
                "box_timing": [{"path": str(p), "sha256": digest(p)} for p in args.box_timing],
                "partial_rounds": [{k: v for k, v in p.items() if k not in ("records", "files_read")}
                                   for p in partials],
                "partial_round_engine": args.partial_round_engine,
                "acknowledge_excess": [{"repo": repo, "reason": reason} for repo, reason in acknowledged.items()],
                "launcher_without_weight_table_sha256": hashlib.sha256(without_table.encode()).hexdigest(),
                "files_read": {
                    "rounds": [files_listing(p, round_files.get(str(p), {})) for p in args.round],
                    "attempt": files_listing(args.attempt, attempt_files),
                    "partial_rounds": [p["files_read"] for p in partials],
                },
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
        # Everything is computed before the first write, so a refusal writes nothing.
        outputs = [(args.manifest, json.dumps(manifest, indent=2) + "\n")]
        if args.times_tsv:
            outputs.append((args.times_tsv, times_tsv(manifest)))
        if args.plan_json:
            outputs.append((args.plan_json, json.dumps(plan_json(manifest), indent=2) + "\n"))
        if args.step1_repos:
            outputs.append((args.step1_repos, step1_repos_file(manifest)))
        if args.write_launcher:
            outputs.append((args.launcher, updated))
        for path, text in outputs:
            path.write_text(text)
        print(block)
        if measured:
            print("\n".join(summary_lines(manifest)))
    except (OSError, ValueError, KeyError, TypeError, IndexError) as exc:
        parser.exit(2, f"weight generation refused: {exc}\n")


if __name__ == "__main__":
    main()
