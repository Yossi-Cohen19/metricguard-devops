#!/usr/bin/env python3
"""Observe every shard and prepare exact-SHA, non-overlapping recovery manifests.

Monitoring only reads S3. Reruns use a fresh round prefix and the launcher's
MG_REPOS_FILE override. ``join`` joins coverage receipts, never report rows;
report artifacts remain at their original immutable attempt prefixes. SCANNED
means the process completed operationally; it grants no engine-health or round
acceptance. Artifact status names the publication rail, not review acceptance.
"""

from __future__ import annotations

import argparse
import hashlib
import json
import re
import shlex
import subprocess
import sys
import time
from collections import Counter
from datetime import UTC, datetime
from pathlib import Path
from typing import Any

if __package__ in (None, ""):
    sys.path.insert(0, str(Path(__file__).resolve().parents[2]))

from scripts.audit.public_report_corpus import (
    MIXED_MARKER,
    MIXED_STATE,
    TERMINAL_MARKERS,
    bind_mixed_terminal,
    mixed_publication_errors,
    mixed_report_prefix,
    mixed_source_shas,
    scan_artifact_names,
    shard_marker_message,
)

Json = dict[str, Any]
TERMINAL = {"DONE", "FAILED", "SPOT_INTERRUPTED", MIXED_STATE}
MARKERS = (
    ("_SPOT_INTERRUPTED", "SPOT_INTERRUPTED"),
    ("_UPLOAD_FAILED", "FAILED"),
    ("_FAILED", "FAILED"),
    ("_DONE", "DONE"),
)


def object_json(text: str) -> Json:
    value = json.loads(text)
    if not isinstance(value, dict):
        raise ValueError("expected a JSON object")
    return value


def identities(text: str) -> dict[str, str]:
    return dict(re.findall(r"(?:^|\s)([a-z_][a-z_0-9]*)=([^\s]+)", text))


def check_sha(value: str) -> str:
    if not re.fullmatch(r"[0-9a-f]{40}", value):
        raise ValueError("engine must be a full lowercase 40-character SHA")
    return value


def write_json(path: Path, value: Json) -> None:
    path.write_text(json.dumps(value, indent=2, sort_keys=True) + "\n")


def validate_manifest(manifest: Json, engine: str) -> dict[str, Json]:
    if manifest.get("engine") != engine:
        raise ValueError("manifest engine does not match requested SHA")
    rows = manifest.get("repos")
    if not isinstance(rows, list):
        raise ValueError("manifest has no repository inventory")
    result: dict[str, Json] = {}
    for row in rows:
        if not isinstance(row, dict) or not isinstance(row.get("url"), str):
            raise ValueError("invalid repository receipt")
        url = row["url"]
        if not url.startswith("https://") or any(char.isspace() for char in url):
            raise ValueError("repository URL must be a whitespace-free https URL")
        if url in result:
            raise ValueError(f"duplicate repository receipt: {url}")
        if not isinstance(row.get("scanned"), bool):
            raise ValueError(f"missing explicit scanned boolean: {url}")
        if row["scanned"] != (row.get("status") == "SCANNED"):
            raise ValueError(f"status and scanned boolean disagree: {url}")
        result[url] = row
    return result


def require_artifact_references(rows: dict[str, Json]) -> None:
    for url, row in rows.items():
        if not row["scanned"] or row.get("report_custody") in {"held", "incomplete"}:
            continue
        if (
            not isinstance(row.get("artifact_prefix"), str)
            or not row["artifact_prefix"].startswith("s3://")
            or row.get("artifact_status") not in {"canonical", "diagnostic-only"}
        ):
            raise ValueError(f"scanned coverage lacks explicit artifact location/status: {url}")


class S3Reader:
    def __init__(self, bucket: str, round_id: str, region: str, request_timeout: float):
        self.bucket = bucket.removeprefix("s3://").rstrip("/")
        self.round_id = round_id
        self.region = region
        self.request_timeout = request_timeout

    def run(self, args: list[str]) -> str:
        result = subprocess.run(
            ["aws", *args, "--region", self.region],
            capture_output=True,
            timeout=self.request_timeout,
            check=False,
        )
        if result.returncode:
            raise ValueError(
                f"S3 read failed (exit {result.returncode}): "
                + result.stderr.decode(errors="replace").strip()
            )
        # Preserve object bytes (not universal-newline translation) for pins hashes.
        return result.stdout.decode("utf-8")

    def keys(self, shard: str | None = None) -> set[str]:
        prefix = f"{self.round_id}/"
        if shard is not None:
            prefix += f"shard-{shard}/"
        value = json.loads(
            self.run(
                [
                    "s3api",
                    "list-objects-v2",
                    "--bucket",
                    self.bucket,
                    "--prefix",
                    prefix,
                    "--query",
                    "Contents[].Key",
                    "--output",
                    "json",
                ]
            )
        )
        if value is None:
            return set()
        if not isinstance(value, list) or not all(isinstance(key, str) for key in value):
            raise ValueError("invalid S3 key listing")
        return set(value)

    def read(self, key: str) -> str:
        return self.run(["s3", "cp", f"s3://{self.bucket}/{key}", "-", "--only-show-errors"])

    def has_content(self, key: str) -> bool:
        """Check current object size without downloading scan and wrapper logs."""
        try:
            size = json.loads(self.run([
                "s3api", "head-object", "--bucket", self.bucket, "--key", key,
                "--query", "ContentLength", "--output", "json",
            ]))
        except subprocess.TimeoutExpired as exc:
            raise ValueError(f"S3 object size read timed out: {key}") from exc
        if type(size) is not int or size < 0:
            raise ValueError(f"invalid S3 object size: {key}")
        return size > 0


def annotate_artifacts(
    reader: S3Reader,
    keys: set[str],
    manifest: Json | None,
    prefix: str,
    attempt: str,
    marker: str | None = None,
) -> None:
    if manifest is None:
        return
    progress = f"{prefix}attempt-{attempt}-in-progress/reports/"
    terminal_prefixes = {
        "_FAILED": f"{prefix}attempt-{attempt}-failed/",
        "_UPLOAD_FAILED": f"{prefix}attempt-{attempt}-upload-failed/",
        "_SPOT_INTERRUPTED": f"{prefix}attempt-{attempt}-spot-interrupted/",
    }
    terminal_prefix = terminal_prefixes.get(marker or "")
    candidates = [progress]
    if terminal_prefix is not None:
        candidates.insert(0, terminal_prefix + "reports/")
        failed = terminal_prefixes["_FAILED"] + "reports/"
        if failed not in candidates:
            candidates.insert(1, failed)
    if marker == "_DONE":
        candidates.insert(0, prefix)
    for row in manifest["repos"]:
        if not row["scanned"]:
            continue
        name = row.get("name") or row["url"].rstrip("/").rsplit("/", 1)[-1].removesuffix(".git")
        if not isinstance(name, str) or not name or "/" in name or name in {".", ".."}:
            raise ValueError("invalid repository artifact name")
        filenames = scan_artifact_names(name)
        artifact_prefix = next(
            (
                candidate
                for candidate in candidates
                if all(candidate + filename in keys for filename in filenames)
            ),
            None,
        )
        row["execution_status"] = row["status"]
        row["acceptance"] = "not_evaluated"
        if terminal_prefix:
            row["terminal_evidence_prefix"] = f"s3://{reader.bucket}/{terminal_prefix}"
        if artifact_prefix is None:
            row.update(
                {
                    "status": "ARTIFACT_UNAVAILABLE",
                    "scanned": False,
                    "artifact_status": "diagnostic-only",
                    "artifact_diagnostic": "No complete four-file result set was listed under this attempt",
                    "missing_artifacts_by_prefix": {
                        f"s3://{reader.bucket}/{candidate}": [
                            filename for filename in filenames if candidate + filename not in keys
                        ]
                        for candidate in candidates
                    },
                }
            )
            row.pop("artifact_prefix", None)
        else:
            row.update(
                {
                    "artifact_prefix": f"s3://{reader.bucket}/{artifact_prefix}",
                    "artifact_status": "canonical"
                    if marker == "_DONE" and artifact_prefix == prefix
                    else "diagnostic-only",
                    "artifact_files": filenames,
                }
            )
    manifest.update(
        {
            "coverage_scope": "operational_only",
            "acceptance": "not_evaluated",
            "engine_health": "not_evaluated",
        }
    )


def observe_mixed(
    reader: S3Reader, keys: set[str], prefix: str, shard: str, engine: str, terminals: set[str],
) -> tuple[str, Json, Json | None]:
    shard_keys = {key.removeprefix(prefix) for key in keys if key.startswith(prefix)}

    def read(key: str) -> bytes | None:
        return reader.read(prefix + key).encode() if key in shard_keys else None

    try:
        mixed = bind_mixed_terminal(terminals, read, round_name=reader.round_id, shard_name=shard)
        marker, manifest = mixed["marker"], mixed["status"]
        if marker["engine"] != engine:
            raise ValueError("mixed terminal engine does not match requested SHA")
    except (ValueError, OSError, subprocess.TimeoutExpired) as exc:
        return "UNCONFIRMED", {"reason": str(exc), "marker": MIXED_MARKER}, None
    try:
        shas = mixed_source_shas(mixed, read)
        errors = mixed_publication_errors(
            mixed, shard_keys, read, has_content=lambda key: reader.has_content(prefix + key),
            source_shas=shas,
        )
        source_error = None
    except (ValueError, OSError, subprocess.TimeoutExpired) as exc:
        shas = {}
        source_error = str(exc)
        errors = {r["name"]: source_error for r in marker["repos"] if r["outcome"] == "published"}
    for row, outcome in zip(manifest["repos"], marker["repos"], strict=True):
        name, kind = row["name"], outcome["outcome"]
        row.update(outcome)
        if kind == "unavailable":
            row["report_custody"] = "unavailable"
            continue
        row["source_commit"] = shas.get(name)
        folder = mixed_report_prefix(mixed, kind)
        files = scan_artifact_names(name)
        if kind == "published" and name not in errors:
            row.update(report_custody="standard", artifact_status="canonical")
        elif kind == "held":
            row.update(report_custody="held", artifact_status="diagnostic-only")
        else:
            row.update(report_custody="incomplete", artifact_status="diagnostic-only")
            row["artifact_diagnostic"] = errors[name]
        if all(folder + file in shard_keys for file in files):
            row["artifact_prefix"] = f"s3://{reader.bucket}/{prefix}{folder}"
            row["artifact_files"] = files
    manifest.update(
        coverage_scope="operational_only", acceptance="not_evaluated", engine_health="not_evaluated",
    )
    return MIXED_STATE, {
        "marker": MIXED_MARKER, "attempt": marker["attempt"], "counts": marker["counts"],
        "publication_errors": errors, "source_error": source_error, "repos": marker["repos"],
    }, manifest


def observe_shard(
    reader: S3Reader,
    keys: set[str],
    shard: str,
    engine: str,
    now: float,
    silent_seconds: float,
    seen: Json | None = None,
) -> tuple[str, Json, Json | None]:
    prefix = f"{reader.round_id}/shard-{shard}/"
    terminals = {marker for marker in TERMINAL_MARKERS if prefix + marker in keys}
    if MIXED_MARKER in terminals:
        return observe_mixed(reader, keys, prefix, shard, engine, terminals)
    launch_key = prefix + "_LAUNCH"
    if launch_key not in keys:
        return "SILENT", {"reason": "launch_manifest_missing"}, None
    launch = identities(reader.read(launch_key))
    if any(
        launch.get(key) != expected
        for key, expected in (("engine", engine), ("round", reader.round_id), ("shard", shard))
    ):
        raise ValueError(f"{shard}: launch identity mismatch")
    attempt = launch.get("attempt")
    if not attempt:
        raise ValueError(f"{shard}: launch attempt is missing")
    manifest = None
    notes: Json = {}
    manifest_key = prefix + "repo_status.json"
    if manifest_key not in keys:
        notes["repo_status_note"] = "repo_status.json absent"
    else:
        text = reader.read(manifest_key)
        try:
            manifest = object_json(text)
        except ValueError as exc:
            # The shard has no inventory for this poll. A repository's own guard
            # heartbeat still counts, and the monitor continues to the other shards.
            # repos.txt stands in only for an absent object.
            notes["repo_status_note"] = f"repo_status.json unreadable: {exc}"
    if manifest is not None:
        if (manifest.get("round"), manifest.get("shard"), manifest.get("attempt")) != (
            reader.round_id,
            shard,
            attempt,
        ):
            raise ValueError(f"{shard}: repository manifest identity mismatch")
        rows = validate_manifest(manifest, engine)
        urls_text = "".join(url + "\n" for url in rows)
        if len(rows) != int(launch["expected"]) or hashlib.sha256(
            urls_text.encode()
        ).hexdigest() != launch.get("map"):
            raise ValueError(f"{shard}: repository manifest map/count mismatch")
    elif prefix + "repos.txt" in keys and manifest_key not in keys:
        urls_text = reader.read(prefix + "repos.txt")
        if hashlib.sha256(urls_text.encode()).hexdigest() != launch.get("map"):
            raise ValueError(f"{shard}: repository inventory map mismatch")
        manifest = {
            "engine": engine,
            "round": reader.round_id,
            "shard": shard,
            "attempt": attempt,
            "repos": [
                {"url": url, "status": "NOT_REACHED", "scanned": False}
                for url in urls_text.splitlines()
                if url
            ],
        }
        if len(validate_manifest(manifest, engine)) != int(launch["expected"]):
            raise ValueError(f"{shard}: repository inventory count mismatch")
    for marker, state in MARKERS:
        if prefix + marker in keys:
            body = identities(shard_marker_message(reader.read(prefix + marker)))
            marker_engine = body.get("engine")
            if state != "DONE" and marker_engine in (None, "unverified"):
                marker_engine = body.get("requested_engine")
            if body.get("attempt") != attempt or marker_engine != engine:
                raise ValueError(f"{shard}: terminal marker identity mismatch")
            if marker == "_FAILED" and body.get("reason") == "no_repositories_cloned":
                if manifest is None or not all(
                    row.get("name") and row.get("status") == "CLONE_FAILED" and row["scanned"] is False
                    for row in manifest["repos"]
                ):
                    return "UNCONFIRMED", {"reason": "clone failure inventory unavailable"}, None
                for row in manifest["repos"]:
                    row.update(outcome="unavailable", report_custody="unavailable", reason="clone_failed")
            annotate_artifacts(reader, keys, manifest, prefix, attempt, marker)
            if state == "DONE" and (
                manifest is None
                or not all(
                    row["scanned"] and row.get("artifact_status") == "canonical"
                    for row in manifest["repos"]
                )
            ):
                return (
                    "FAILED",
                    {"reason": "done_without_complete_canonical_results", **notes},
                    manifest,
                )
            if state == "DONE" and manifest is not None and prefix + "repo_shas.json" in keys:
                try:
                    shas = object_json(reader.read(prefix + "repo_shas.json"))
                except (ValueError, OSError, subprocess.TimeoutExpired) as exc:
                    notes["source_note"] = str(exc)
                else:
                    for row in manifest["repos"]:
                        sha = shas.get(row.get("name"))
                        if isinstance(sha, str) and re.fullmatch(r"[0-9a-f]{40}", sha):
                            row["source_commit"] = sha
            return state, {"marker": marker, "attempt": attempt, **notes}, manifest
    annotate_artifacts(reader, keys, manifest, prefix, attempt)
    hb_key = prefix + "heartbeat.json"
    if hb_key not in keys:
        return "SILENT", {"reason": "heartbeat_missing", "attempt": attempt, **notes}, manifest
    heartbeat = object_json(reader.read(hb_key))
    if (
        heartbeat.get("engine"),
        heartbeat.get("round"),
        heartbeat.get("shard"),
        heartbeat.get("attempt"),
    ) != (engine, reader.round_id, shard, attempt):
        raise ValueError(f"{shard}: heartbeat identity mismatch")
    age = max(0.0, now - float(heartbeat["updated_at"]))
    repo_status = repository_status(manifest, heartbeat.get("repo"))
    if seen is not None and repository_running(repo_status, heartbeat):
        # Observation-only facts for the OVERDUE signal; never printed as state.
        seen.update(
            {
                "attempt": attempt,
                "repo": heartbeat.get("repo"),
                "attempt_identity": heartbeat.get("attempt_identity"),
                "updated_at": float(heartbeat["updated_at"]),
                # stall_guard.heartbeat(): seconds since the guarded command for
                # this repo started (stall_guard.py run loop: elapsed = now - start).
                "elapsed_seconds": heartbeat.get("elapsed_seconds"),
            }
        )
    if age > silent_seconds:
        state = "SILENT"
    elif heartbeat.get("state") == "STALLED":
        state = "STALLED"
    else:
        state = "STARTED"
    detail: Json = {
        "repo": heartbeat.get("repo"),
        # The heartbeat's repo row: RUNNING means its phase and age are that
        # repository's; anything else means a shard phase runs after it.
        "repo_status": repo_status,
        "phase": heartbeat.get("phase"),
        "heartbeat_age_seconds": round(age, 1),
        "attempt": attempt,
        **notes,
    }
    if repo_status != "RUNNING" and repository_running(repo_status, heartbeat):
        detail["repo_running"] = (
            "per the repository's own guard heartbeat; its row is absent or stale"
        )
    elif repo_status == "RUNNING" and not repository_running(repo_status, heartbeat):
        detail["repo_running"] = "no: its row says RUNNING but its guard no longer heartbeats"
    return state, detail, manifest


def repository_status(manifest: Json | None, repo: Any) -> str | None:
    """The status of *repo*'s row in the shard's repository manifest, if any.

    None when the shard has no readable status object (none, for a torn one;
    the repos.txt stand-in rows of an absent one carry no name) or no row names
    the repository.
    """
    if manifest is None or not isinstance(repo, str) or not repo:
        return None
    return next(
        (str(row.get("status")) for row in manifest["repos"] if row.get("name") == repo), None
    )


def own_guard_heartbeat(heartbeat: Json) -> bool:
    """Whether the per-repository guard of the heartbeat's repository wrote it.

    Only a guard run with a repository (the wrapper's ``timeout`` shim,
    stall_guard.py:501-518; no script passes ``run --repo``) passes its stack
    sampler's line, ``STACKS repo=<repo> samples=<n> last=<t>`` (:291-292), on
    every heartbeat after its first: the loop (:426-427), the stop (:431-432)
    and the end (:459-466). Every guard run without a repository (the shard
    wrapper, health validation, source attribution, clone, pin and build
    steps) passes ``""`` (``sampler.line() if repo else ""``), as do init,
    finalize and the CPU probe (:212, :496, :528). The run's first heartbeat
    and the deadline refusal (:355, :359) carry ``""`` and elapsed 0, so
    nothing that could be overdue is lost.
    """
    repo, stacks = heartbeat.get("repo"), heartbeat.get("stacks")
    return (
        isinstance(repo, str)
        and bool(repo)
        and isinstance(stacks, str)
        and stacks.startswith(f"STACKS repo={repo} ")
    )


#: A row that says nothing about the run (absent, unreadable, no row) or says it
#: has not started: an S3 copy older than the heartbeat (the per-repository guard
#: sets RUNNING before its first heartbeat, stall_guard.py:357-359).
ROW_UNKNOWN_OR_BEHIND = (None, "NOT_REACHED")


def repository_running(status: str | None, heartbeat: Json) -> bool:
    """Whether the heartbeat's elapsed time is its repository's own run.

    Since 2026-11-09 a heartbeat without ``--repo`` (the shard wrapper between
    and after repositories, health validation, source attribution) names the
    shard's current attempt, i.e. the last scanned repository, with the
    phase's own elapsed time (stall_guard.py:162-168). It is a repository's run
    when its row says RUNNING (the per-repository guard sets it before its
    first heartbeat, :357-359; finalize ends every RUNNING row before the
    post-scan phases, :492-493), or when the row is unknown or behind and the
    heartbeat is the repository's own guard's (own_guard_heartbeat): a missing,
    torn or late status copy never silences a running repository. A row that
    says the run ended (EXITED, FAILED, TIMED_OUT, ...) beside the guard's last
    heartbeat is a finished run. The shard wrapper writes only when the
    per-repository heartbeat is 25 s old (:158-161), so a shard-wrapper
    heartbeat is never a repository's run, even beside a row a killed
    per-repository guard left RUNNING.
    """
    if heartbeat.get("phase") == "shard-wrapper":
        return False
    if status == "RUNNING":
        return True
    return status in ROW_UNKNOWN_OR_BEHIND and own_guard_heartbeat(heartbeat)


def recovery_plan(manifests: list[Json], engine: str, round_id: str, shards: list[str]) -> Json:
    rows: dict[str, Json] = {}
    for manifest in manifests:
        manifest_rows = validate_manifest(manifest, engine)
        require_artifact_references(manifest_rows)
        for url, row in manifest_rows.items():
            if url in rows:
                raise ValueError(f"repository assigned to multiple shards: {url}")
            rows[url] = {
                **row,
                "round": manifest["round"],
                "shard": manifest["shard"],
                "attempt": manifest["attempt"],
            }
    missing_shards = sorted(set(shards) - {str(m["shard"]) for m in manifests})
    result = {
        "schema_version": "metricguard.round_coverage.v1",
        "coverage_scope": "operational_only",
        "acceptance": "not_evaluated",
        "engine_health": "not_evaluated",
        "engine": engine,
        "round": round_id,
        "repos": list(rows.values()),
        "missing_inventory_shards": missing_shards,
        "scanned": sum(row["scanned"] for row in rows.values()),
        "not_scanned": sum(not row["scanned"] for row in rows.values()),
        "complete": not missing_shards and all(row["scanned"] for row in rows.values()),
    }
    if any("report_custody" in row for row in rows.values()):
        result.update(publication_coverage(rows.values()))
    return result


def publication_coverage(rows: Any) -> Json:
    counts = Counter(
        row.get("report_custody", "standard" if row.get("artifact_status") == "canonical" else "incomplete")
        for row in rows
    )
    return {
        "standard_reports": counts["standard"], "held_reports": counts["held"],
        "unavailable": counts["unavailable"], "incomplete_reports": counts["incomplete"],
        "publication_complete": counts["standard"] == counts.total(),
    }


def rerun_scan_options(
    reader: S3Reader, keys: set[str], shards: list[str], engine: str,
    *, attempts: dict[str, str] | None = None,
) -> tuple[dict[str, str], dict[str, str] | None]:
    options: dict[str, str] = {}
    for shard in shards:
        key = f"{reader.round_id}/shard-{shard}/_LAUNCH"
        if key not in keys:
            raise ValueError(f"{shard}: launch manifest missing; scan options unknown")
        launch_text = reader.read(key)
        launch = identities(launch_text)
        if any(
            launch.get(name) != expected
            for name, expected in (("engine", engine), ("round", reader.round_id), ("shard", shard))
        ):
            raise ValueError(f"{shard}: launch identity mismatch")
        if attempts and shard in attempts and launch.get("attempt") != attempts[shard]:
            raise ValueError(f"{shard}: launch changed during coverage observation")
        current = {}
        for name, default in (
            ("source_namespace_memo", "default"),
            ("repo_pins_sha256", ""),
            # Absent on pre-L118c manifests: no threshold, spread not recorded.
            ("ondemand_min_est_minutes", "none"),
            ("subnet_spread", "unrecorded"),
        ):
            values = re.findall(rf"(?:^|\s){name}=([^\s]*)", launch_text)
            if len(values) > 1 or values == [""]:
                raise ValueError(f"{shard}: invalid or duplicate {name} value")
            current[name] = values[0] if values else default
        if current["source_namespace_memo"] not in {"0", "1", "default"}:
            raise ValueError(f"{shard}: invalid source_namespace_memo value")
        if current["ondemand_min_est_minutes"] != "none" and not re.fullmatch(
            r"[1-9][0-9]{0,5}", current["ondemand_min_est_minutes"]
        ):
            raise ValueError(f"{shard}: invalid ondemand_min_est_minutes value")
        if current["subnet_spread"] not in {"0", "1", "unrecorded"}:
            raise ValueError(f"{shard}: invalid subnet_spread value")
        digest = current["repo_pins_sha256"]
        if not digest:
            raise ValueError(
                f"{shard}: pre-L109 manifest has no repo_pins_sha256; "
                "pins status is unknown and pre-L109 inline pins cannot be reproduced from S3"
            )
        if digest != "none" and not re.fullmatch(r"[0-9a-f]{64}", digest):
            raise ValueError(f"{shard}: invalid repo_pins_sha256 value")
        for name, value in current.items():
            if name in options and options[name] != value:
                raise ValueError(f"shards disagree on {name}")
        options = current
    if not options:
        raise ValueError("no launch manifests; scan options unknown")
    if options["repo_pins_sha256"] == "none":
        return options, None
    key = f"{reader.round_id}/_repo_pins.txt"
    if key not in keys:
        raise ValueError(f"round pins object missing: {key}")
    body = reader.read(key)
    if hashlib.sha256(body.encode("utf-8")).hexdigest() != options["repo_pins_sha256"]:
        raise ValueError(f"round pins object SHA-256 mismatch: {key}")
    pins: dict[str, str] = {}
    for line in body.splitlines():
        match = re.fullmatch(r"([A-Za-z0-9._-]+) ([0-9a-f]{40})", line)
        if match is None or match[1] in pins:
            raise ValueError("round pins object has invalid or duplicate launcher pins")
        pins[match[1]] = match[2]
    canonical = "".join(f"{name} {sha}\n" for name, sha in sorted(pins.items()))
    if not pins or canonical != body:
        raise ValueError("round pins object is not canonical; launcher would change its hash")
    return options, pins


def save_plan(
    plan: Json,
    directory: Path,
    supplement_round: str,
    reader: S3Reader,
    keys: set[str],
    shards: list[str],
    nonterminal: list[str] | None = None,
    *,
    scope: str = "missing-scans",
    retry_unavailable: bool = False,
) -> None:
    directory.mkdir(parents=True, exist_ok=True)
    selected_rows = [
        row for row in plan["repos"]
        if (
            row.get("report_custody") in {"held", "incomplete"} and row["scanned"]
            if scope == "held-reports"
            else not row["scanned"] and (row.get("report_custody") != "unavailable" or retry_unavailable)
        )
    ]
    affected = sorted(row["url"] for row in selected_rows)
    repo_file = (directory / "rerun_repos.txt").resolve()
    repo_file.write_text("".join(url + "\n" for url in affected))
    value = {
        "engine": plan["engine"],
        "original_round": plan["round"],
        "supplement_round": supplement_round,
        "repos": affected,
        "missing_inventory_shards": plan["missing_inventory_shards"],
    }
    if "standard_reports" in plan:
        value.update(
            scope=scope,
            held_or_incomplete=sorted(
                row["url"] for row in plan["repos"]
                if row["scanned"] and row.get("report_custody") in {"held", "incomplete"}
            ),
            unavailable=sorted(
                row["url"] for row in plan["repos"] if row.get("report_custody") == "unavailable"
            ),
            retry_unavailable=retry_unavailable,
        )
    blocked = None
    try:
        attempts = {row["shard"]: row["attempt"] for row in plan["repos"]}
        options, pins = rerun_scan_options(reader, keys, shards, plan["engine"], attempts=attempts)
        value.update(options)
        value["repo_pins_file"] = None
        if "standard_reports" in plan:
            for row in plan["repos"]:
                if (pinned := (pins or {}).get(row.get("name"))) and not row.get("source_commit"):
                    row["source_commit"] = pinned
            if selected_rows:
                exact_pins = {}
                for row in selected_rows:
                    name, source = row.get("name"), row.get("source_commit")
                    if not name or not source or ((pins or {}).get(name, source) != source):
                        raise ValueError(f"supplement source pin unavailable or inconsistent for {row['url']}")
                    exact_pins[name] = source
                pins = exact_pins
        if pins is not None:
            pins_file = (directory / "rerun_repo_pins.json").resolve()
            write_json(pins_file, pins)
            value["repo_pins_file"] = str(pins_file)
    except (ValueError, OSError, subprocess.TimeoutExpired) as exc:
        blocked = str(exc)
    if plan["missing_inventory_shards"]:
        blocked = "missing authoritative repo inventories for " + ",".join(
            plan["missing_inventory_shards"]
        )
    if nonterminal:
        # A --once snapshot: the not-scanned rows include repositories that a
        # running shard may still scan (or is scanning), so a command now could
        # scan them twice. rerun_repos.txt keeps the full list, for reading.
        value["nonterminal_shards"] = list(nonterminal)
        reason = (
            "shards not terminal: "
            + ",".join(nonterminal)
            + "; a rerun list is valid only when every shard is terminal"
        )
        blocked = reason if blocked is None else f"{reason}; {blocked}"
    write_json(directory / "round_coverage.json", plan)
    if blocked is not None:
        value["blocked_reason"] = blocked
        print(f"RERUN BLOCKED: {blocked}", flush=True)
    elif affected:
        # A supplement has new shard numbers. Clear inherited placement too,
        # including a conflicting spread/explicit-subnet pair from the shell.
        # The recorded on-demand threshold and a recorded spread are then set
        # again after the prefix, so the supplement keeps the original's market
        # policy and placement diversity (by its own new shard numbers).
        environment = (
            "env -u MG_SOURCE_NAMESPACE_MEMO -u MG_REPO_PINS_FILE "
            "-u MG_SCAN_SUBNET_SPREAD -u MG_SCAN_SUBNET_ID -u MG_ONDEMAND_MIN_EST_MINUTES "
        )
        if options["subnet_spread"] == "1":
            environment += "MG_SCAN_SUBNET_SPREAD=1 "
        if options["ondemand_min_est_minutes"] != "none":
            environment += f"MG_ONDEMAND_MIN_EST_MINUTES={options['ondemand_min_est_minutes']} "
        if options["source_namespace_memo"] != "default":
            environment += f"MG_SOURCE_NAMESPACE_MEMO={options['source_namespace_memo']} "
        if value["repo_pins_file"] is not None:
            environment += f"MG_REPO_PINS_FILE={shlex.quote(value['repo_pins_file'])} "
        value["command"] = (
            environment + f"MG_SCAN_BRANCH={shlex.quote(plan['engine'])} "
            f"MG_REPOS_FILE={shlex.quote(str(repo_file))} "
            f"MG_NUM_SHARDS={min(40, len(affected))} "
            "bash scripts/ec2/open_ec2_active_findings_scan.sh "
            f"{shlex.quote(supplement_round)}"
        )
        print(f"RERUN {value['command']}", flush=True)
    write_json(directory / "rerun_plan.json", value)


def join_coverage(base: Json, supplements: list[Json]) -> Json:
    engine = check_sha(str(base.get("engine", "")))
    rows = validate_manifest(base, engine)
    require_artifact_references(rows)
    if base.get("missing_inventory_shards"):
        raise ValueError("cannot join a round with missing repository inventories")
    joined = {url: {**row, "acceptance": "not_evaluated"} for url, row in rows.items()}
    rounds = {base.get("round")}
    for supplement in supplements:
        if not supplement.get("round") or supplement["round"] in rounds:
            raise ValueError("supplement must use a different, fresh round")
        rounds.add(supplement["round"])
        if supplement.get("missing_inventory_shards"):
            raise ValueError("supplement has missing repository inventories")
        extra = validate_manifest(supplement, engine)
        require_artifact_references(extra)
        for url, row in extra.items():
            if url not in joined:
                raise ValueError(f"supplement repository was not in original round: {url}")
            if row["scanned"]:
                previous = joined[url]
                if previous["scanned"] and previous.get("report_custody") not in {"held", "incomplete"}:
                    raise ValueError(f"duplicate successful scan: {url}")
                if "standard_reports" in base and (
                    row.get("artifact_status") != "canonical"
                    or not previous.get("source_commit") or previous["source_commit"] != row.get("source_commit")
                ):
                    raise ValueError(f"supplement does not bind a standard report to the original source: {url}")
                joined[url] = {**row, "acceptance": "not_evaluated"}
                if "standard_reports" in base:
                    joined[url]["original_outcome"] = previous.get("outcome")
    result = {
        **base,
        "coverage_scope": "operational_only",
        "acceptance": "not_evaluated",
        "engine_health": "not_evaluated",
        "repos": list(joined.values()),
        "scanned": sum(row["scanned"] for row in joined.values()),
        "not_scanned": sum(not row["scanned"] for row in joined.values()),
        "complete": all(row["scanned"] for row in joined.values()),
    }
    if "standard_reports" in base or any("report_custody" in row for row in joined.values()):
        result.update(publication_coverage(joined.values()))
    return result


OVERDUE_FACTOR = 1.5
OVERDUE_GRACE_SECONDS = 1800


def load_plan(path: Path, engine: str, shards: list[str]) -> dict[tuple[str, str], float]:
    """Per-(shard, repo) estimated seconds from the launcher's MG_PRINT_SPLIT_JSON."""
    plan = object_json(path.read_text())
    if plan.get("schema_version") != "metricguard.round_plan.v1":
        raise ValueError("--plan is not a metricguard.round_plan.v1 document")
    if plan.get("engine") != engine:
        raise ValueError("--plan engine does not match requested SHA")
    estimates: dict[tuple[str, str], float] = {}
    planned = set()
    for row in plan.get("shards") or []:
        shard = row.get("shard") if isinstance(row, dict) else None
        if not isinstance(shard, str) or shard in planned:
            raise ValueError("--plan has an invalid or duplicate shard")
        planned.add(shard)
        for repo in row.get("repos") or []:
            name, estimate = repo.get("name"), repo.get("estimate_seconds")
            if not isinstance(name, str) or (shard, name) in estimates:
                raise ValueError(f"--plan has an invalid or duplicate repo in {shard}")
            if estimate is None:
                continue  # unknown forecast: no OVERDUE bound, never zero
            if (
                isinstance(estimate, bool)
                or not isinstance(estimate, (int, float))
                or estimate <= 0
            ):
                raise ValueError(f"--plan has an invalid estimate for {shard} {name}")
            estimates[shard, name] = float(estimate)
    missing = sorted(set(shards) - planned)
    if missing:
        raise ValueError("--plan lacks shards: " + ",".join(missing))
    return estimates


class OverdueTracker:
    """Observation only: prints OVERDUE once per repo run; never a state or a rerun.

    The monitor feeds it only heartbeats of a repository whose row says RUNNING
    (repository_running). A repo's start is the heartbeat's updated_at minus
    its elapsed_seconds (the producer's time since the repo's guarded command
    began), so a restarted or --once monitor sees the true runtime; without a
    usable elapsed_seconds it is the first observed heartbeat naming that repo.
    The earliest start wins within one run, keyed by the per-repository attempt
    identity (oss_scan_simple.sh's PY_UI_POINTER), so a second run of the same
    repository in the same shard attempt starts its own clock.
    """

    def __init__(self, estimates: dict[tuple[str, str], float]):
        self.estimates = estimates
        self.starts: dict[tuple[str, str, str, int | None], float] = {}
        self.reported: set[tuple[str, str, str, int | None]] = set()

    def observe(self, shard: str, seen: Json, now: float) -> str | None:
        repo = seen.get("repo")
        if not isinstance(repo, str) or (shard, repo) not in self.estimates:
            return None
        identity = seen.get("attempt_identity")
        run = (
            identity.get("sequence")
            if isinstance(identity, dict)
            and identity.get("repo") == repo
            and type(identity.get("sequence")) is int
            else None
        )
        key = (shard, str(seen.get("attempt")), repo, run)
        start = float(seen["updated_at"])
        elapsed_seconds = seen.get("elapsed_seconds")
        if (
            isinstance(elapsed_seconds, (int, float))
            and not isinstance(elapsed_seconds, bool)
            and elapsed_seconds >= 0
        ):
            start -= float(elapsed_seconds)
        start = min(self.starts.get(key, start), start)
        self.starts[key] = start
        estimate = self.estimates[shard, repo]
        elapsed = now - float(start)
        if key in self.reported or elapsed <= OVERDUE_FACTOR * estimate + OVERDUE_GRACE_SECONDS:
            return None
        self.reported.add(key)
        return f"OVERDUE {shard} {repo} elapsed={int(elapsed)} estimate={int(estimate)}"


def monitor(args: argparse.Namespace) -> int:
    check_sha(args.engine)
    shards = args.shards.split(",")
    if not shards or any(not re.fullmatch(r"S[1-9][0-9]*", shard) for shard in shards):
        raise ValueError("--shards must be comma-separated S1,S2,... identifiers")
    if len(set(shards)) != len(shards):
        raise ValueError("duplicate shard identifier")
    if args.supplement_round == args.round:
        raise ValueError("reruns require a fresh supplement round")
    reader = S3Reader(args.bucket, args.round, args.region, args.request_timeout)
    overdue = (
        OverdueTracker(load_plan(args.plan, args.engine, shards)) if args.plan is not None else None
    )
    states: dict[str, str] = {}
    unreadable: dict[str, str] = {}
    reported_stalls: set[tuple[str, str, str]] = set()
    manifests: dict[str, Json] = {}
    started = time.monotonic()
    while True:
        print(f"PASS_START {datetime.now(UTC).isoformat()}", flush=True)
        keys = reader.keys()
        for shard in shards:
            seen: Json = {}
            now = time.time()
            state, detail, manifest = observe_for_pass(
                reader, keys, shard, args.engine, now, args.silent_seconds, seen
            )
            if overdue is not None and seen and state in {"STARTED", "STALLED"}:
                line = overdue.observe(shard, seen, now)
                if line is not None:
                    print(line, flush=True)
            if manifest is not None:
                manifests[shard] = manifest
                # A repo can stall and the next one start between polls. Persisted
                # receipts ensure that transition is still printed exactly once.
                for row in manifest["repos"]:
                    event = (shard, str(manifest["attempt"]), row["url"])
                    if row["status"] == "STALLED" and event not in reported_stalls:
                        print(
                            f"{shard} STALLED "
                            + json.dumps(
                                {"repo": row["url"], "attempt": manifest["attempt"]}, sort_keys=True
                            ),
                            flush=True,
                        )
                        reported_stalls.add(event)
                        states[shard] = "STALLED"
            note = str(detail.get("repo_status_note", ""))
            torn = note if note.startswith("repo_status.json unreadable") else ""
            if states.get(shard) != state or unreadable.get(shard, "") != torn:
                print(f"{shard} {state} {json.dumps(detail, sort_keys=True)}", flush=True)
                states[shard] = state
            if torn:
                unreadable[shard] = torn
                # The current status cannot confirm any earlier inventory.
                manifests.pop(shard, None)
            else:
                unreadable.pop(shard, None)
            if state in {"READ_ERROR", "UNCONFIRMED"}:
                manifests.pop(shard, None)
                print(f"ERROR: {detail['reason']}", file=sys.stderr)
                print(f"PASS_END {datetime.now(UTC).isoformat()}", flush=True)
                return 2
        print(f"PASS_END {datetime.now(UTC).isoformat()}", flush=True)
        terminal = all(states.get(shard) in TERMINAL for shard in shards)
        expired = time.monotonic() - started >= args.max_wait_seconds
        if terminal or expired or args.once:
            plan = recovery_plan(list(manifests.values()), args.engine, args.round, shards)
            # Past --max-wait-seconds (beyond the instance limit) a shard still
            # without a terminal marker is lost and its rows belong in the
            # rerun; a --once snapshot taken earlier is not a rerun list.
            nonterminal = (
                []
                if terminal or expired
                else [shard for shard in shards if states.get(shard) not in TERMINAL]
            )
            save_plan(
                plan, args.output, args.supplement_round, reader, keys, shards, nonterminal,
                scope=args.supplement_scope, retry_unavailable=args.retry_unavailable,
            )
            if expired and not terminal:
                print("MONITOR_TIMEOUT: shards remain nonterminal", file=sys.stderr)
                return 2
            if terminal and any(state == MIXED_STATE for state in states.values()):
                return 5
            return (
                0
                if terminal
                and all(state == "DONE" for state in states.values())
                and plan["complete"]
                else 1
            )
        time.sleep(args.poll_seconds)


def observe_for_pass(
    reader: S3Reader, keys: set[str], shard: str, engine: str, now: float,
    silent_seconds: float, seen: Json,
) -> tuple[str, Json, Json | None]:
    prefix = f"{reader.round_id}/shard-{shard}/"
    try:
        try:
            result = observe_shard(reader, keys, shard, engine, now, silent_seconds, seen)
        except (ValueError, OSError, subprocess.TimeoutExpired) as exc:
            result = ("READ_ERROR", {"reason": str(exc)}, None)
        if result[0] in {"STARTED", "SILENT", "READ_ERROR"}:
            fresh = reader.keys(shard)
            terminals = {prefix + marker for marker in TERMINAL_MARKERS}
            if fresh & terminals or (
                prefix + "_LAUNCH" not in keys and prefix + "_LAUNCH" in fresh
            ):
                seen.clear()
                return observe_shard(reader, fresh, shard, engine, now, silent_seconds, seen)
        return result
    except (ValueError, OSError, subprocess.TimeoutExpired) as exc:
        return "READ_ERROR", {"reason": str(exc)}, None


def positive(value: str) -> float:
    number = float(value)
    if number <= 0:
        raise argparse.ArgumentTypeError("must be positive")
    return number


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    commands = parser.add_subparsers(dest="command", required=True)
    watch = commands.add_parser("monitor")
    watch.add_argument("round")
    watch.add_argument("--engine", required=True)
    watch.add_argument("--shards", required=True)
    watch.add_argument("--bucket", default="metricguard-mega-scans-REDACTED")
    watch.add_argument("--region", default="us-east-1")
    watch.add_argument("--poll-seconds", type=positive, default=30)
    watch.add_argument("--silent-seconds", type=positive, default=180)
    watch.add_argument("--request-timeout", type=positive, default=15)
    watch.add_argument("--max-wait-seconds", type=positive, default=36600)
    watch.add_argument("--output", type=Path, required=True)
    watch.add_argument("--supplement-round", required=True)
    watch.add_argument("--supplement-scope", choices=("missing-scans", "held-reports"), default="missing-scans")
    watch.add_argument("--retry-unavailable", action="store_true")
    watch.add_argument("--once", action="store_true")
    watch.add_argument(
        "--plan",
        type=Path,
        help="MG_PRINT_SPLIT_JSON plan; prints OVERDUE when a repo runs past "
        "1.5 x its estimate + 30 min (observation only)",
    )
    join = commands.add_parser("join")
    join.add_argument("base", type=Path)
    join.add_argument("supplements", type=Path, nargs="+")
    join.add_argument("--output", type=Path, required=True)
    args = parser.parse_args()
    try:
        if args.command == "monitor":
            return monitor(args)
        value = join_coverage(
            object_json(args.base.read_text()),
            [object_json(path.read_text()) for path in args.supplements],
        )
        write_json(args.output, value)
        print(
            f"operational_scanned={value['scanned']} not_scanned={value['not_scanned']} "
            "acceptance=not_evaluated engine_health=not_evaluated"
        )
        return 0 if value["complete"] else 1
    except (ValueError, OSError, subprocess.TimeoutExpired) as exc:
        print(f"ERROR: {exc}", file=sys.stderr)
        return 2


if __name__ == "__main__":
    raise SystemExit(main())
