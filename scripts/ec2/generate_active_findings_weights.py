#!/usr/bin/env python3
"""Rebuild positional LPT weights from baseline walls and classifier samples.

No scans, subprocesses or network access. See the recipe above REPO_WEIGHTS_SEC
in open_ec2_active_findings_scan.sh. A weight is ceil(baseline elapsed seconds +
forecast classification seconds); the baseline's old classification is retained
as conservative overhead. Forecasts are scheduling inputs, never acceptance.
"""

from __future__ import annotations

import argparse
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
            for line in log.read_text(errors="replace").splitlines():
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
                    "log": str(log), "source_commit": commit,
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


def weight_block(manifest: dict) -> str:
    values = [str(row["weight_seconds"]) for row in manifest["repos"]]
    lines = ["REPO_WEIGHTS_SEC=(",
             f"  # {len(values)} positional forecasts; generated by generate_active_findings_weights.py.",
             f"  # Single-space-joined SHA256: {manifest['weights_sha256']}"]
    lines += ["  " + " ".join(values[i:i + 16]) for i in range(0, len(values), 16)]
    return "\n".join([*lines, ")"])


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--launcher", type=Path, default=Path(__file__).with_name(
        "open_ec2_active_findings_scan.sh"))
    parser.add_argument("--cost-file", type=Path, required=True)
    parser.add_argument("--round", type=Path, action="append", required=True,
                        help="repeat for disjoint baseline main and supplement rounds")
    parser.add_argument("--pins-file", type=Path)
    parser.add_argument("--manifest", type=Path, required=True)
    parser.add_argument("--write-launcher", action="store_true")
    args = parser.parse_args()
    source = args.launcher.read_text()
    try:
        costs = json.loads(args.cost_file.read_text())
        pins = json.loads(args.pins_file.read_text()) if args.pins_file else None
        manifest = generate(source, costs, baseline_reports(args.round), pins)
        manifest["inputs"] = {
            "cost_file": str(args.cost_file), "cost_file_sha256": digest(args.cost_file),
            "rounds": [str(p) for p in args.round],
            "pins_file": str(args.pins_file) if args.pins_file else None,
            "pins_sha256": digest(args.pins_file) if args.pins_file else None,
        }
        block = weight_block(manifest)
        updated, count = re.subn(r"^REPO_WEIGHTS_SEC=\(\n.*?^\)", block, source,
                                 flags=re.M | re.S)
        if count != 1:
            raise ValueError("expected exactly one positional weight block")
        args.manifest.write_text(json.dumps(manifest, indent=2) + "\n")
        if args.write_launcher:
            args.launcher.write_text(updated)
        print(block)
    except (OSError, ValueError, KeyError, TypeError, IndexError) as exc:
        parser.exit(2, f"weight generation refused: {exc}\n")


if __name__ == "__main__":
    main()
