#!/usr/bin/env python3
"""Observe Traps launch JSONL records using read-only S3 and EC2 requests.

Usage: traps_stall_monitor.py --launches /path/to/traps-launches.jsonl
The instance watchdog owns termination. This observer exits when every run has
a terminal marker or is LOST, or when its own bounded wait expires.
"""

from __future__ import annotations

import argparse
import json
import math
import re
import subprocess
import sys
import time
from pathlib import Path
from typing import Any
from urllib.parse import urlsplit

Json = dict[str, Any]
TERMINAL = {"DONE", "FAILED", "CONFLICT", "LOST"}


def object_json(text: str) -> Json:
    value = json.loads(text)
    if not isinstance(value, dict):
        raise ValueError("expected a JSON object")
    return value


def finite_number(value: Any, name: str) -> float:
    if isinstance(value, bool) or not isinstance(value, (int, float)) or not math.isfinite(value):
        raise ValueError(f"{name} must be a finite number")
    return float(value)


def read_launches(path: Path) -> list[Json]:
    records: list[Json] = []
    seen_ids: set[str] = set()
    seen_prefixes: set[str] = set()
    for number, line in enumerate(path.read_text().splitlines(), 1):
        if not line.strip():
            continue
        row = object_json(line)
        for name in ("instance_id", "s3_prefix", "run_id", "requested_engine", "region"):
            if not isinstance(row.get(name), str) or not row[name]:
                raise ValueError(f"launch line {number}: missing {name}")
        if not re.fullmatch(r"i-[0-9a-f]+", row["instance_id"]):
            raise ValueError(f"launch line {number}: invalid instance_id")
        if not re.fullmatch(r"[0-9a-f]{40}", row["requested_engine"]):
            raise ValueError(f"launch line {number}: requested_engine must be a full 40-hex SHA")
        parts = urlsplit(row["s3_prefix"])
        if (
            parts.scheme != "s3"
            or not parts.netloc
            or parts.query
            or parts.fragment
            or not parts.path.strip("/")
            or any(char.isspace() for char in row["s3_prefix"])
        ):
            raise ValueError(f"launch line {number}: invalid s3_prefix")
        row["s3_prefix"] = row["s3_prefix"].rstrip("/")
        if row["s3_prefix"].rsplit("/", 1)[-1] != row["run_id"]:
            raise ValueError(f"launch line {number}: prefix does not end in run_id")
        finite_number(row.get("launched_at"), "launched_at")
        if row["instance_id"] in seen_ids or row["s3_prefix"] in seen_prefixes:
            raise ValueError(f"launch line {number}: duplicate instance or prefix")
        seen_ids.add(row["instance_id"])
        seen_prefixes.add(row["s3_prefix"])
        records.append(row)
    if not records:
        raise ValueError("launch list is empty")
    return records


class AwsReader:
    def __init__(self, launch: Json, request_timeout: float, deadline: float):
        self.launch = launch
        self.timeout = request_timeout
        self.deadline = deadline
        parts = urlsplit(launch["s3_prefix"])
        self.bucket = parts.netloc
        self.prefix = parts.path.lstrip("/").rstrip("/") + "/"

    def run(self, args: list[str], *, missing_instance: bool = False) -> str | None:
        remaining = self.deadline - time.monotonic()
        if remaining <= 0:
            raise TimeoutError("monitor deadline reached")
        result = subprocess.run(
            ["aws", *args, "--region", self.launch["region"], "--no-cli-pager"],
            capture_output=True,
            text=True,
            timeout=min(self.timeout, remaining),
            check=False,
        )
        if result.returncode:
            if missing_instance and "(InvalidInstanceID.NotFound)" in result.stderr:
                return None
            raise ValueError(
                f"AWS {args[0]} {args[1]} failed (exit {result.returncode}): "
                + result.stderr.strip()
            )
        return result.stdout

    def keys(self) -> set[str]:
        value = json.loads(
            self.run(
                [
                    "s3api",
                    "list-objects-v2",
                    "--bucket",
                    self.bucket,
                    "--prefix",
                    self.prefix,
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
            raise ValueError("invalid S3 listing")
        return {key.removeprefix(self.prefix) for key in value if key.startswith(self.prefix)}

    def read(self, name: str) -> str:
        result = self.run(
            ["s3", "cp", f"{self.launch['s3_prefix']}/{name}", "-", "--only-show-errors"]
        )
        assert result is not None
        return result

    def instance(self) -> Json | None:
        text = self.run(
            [
                "ec2",
                "describe-instances",
                "--instance-ids",
                self.launch["instance_id"],
                "--output",
                "json",
            ],
            missing_instance=True,
        )
        if text is None:
            return None
        data = object_json(text)
        rows = [row for reservation in data["Reservations"] for row in reservation["Instances"]]
        if not rows:
            return None
        if len(rows) != 1 or rows[0].get("InstanceId") != self.launch["instance_id"]:
            raise ValueError("EC2 instance identity mismatch")
        return rows[0]

    def spot_requests(self) -> list[Json]:
        data = object_json(
            self.run(
                [
                    "ec2",
                    "describe-spot-instance-requests",
                    "--filters",
                    f"Name=instance-id,Values={self.launch['instance_id']}",
                    "--output",
                    "json",
                ]
            )
        )
        rows = data["SpotInstanceRequests"]
        if not isinstance(rows, list) or any(
            not isinstance(row, dict) or row.get("InstanceId") != self.launch["instance_id"]
            for row in rows
        ):
            raise ValueError("EC2 spot request identity mismatch")
        return rows


def validate_identity(value: Json, launch: Json, required: tuple[str, ...] = ()) -> None:
    for name in required:
        if name not in value:
            raise ValueError(f"{launch['instance_id']}: missing {name} identity")
    for name in ("run_id", "requested_engine", "instance_id"):
        if name in value and value[name] != launch[name]:
            raise ValueError(f"{launch['instance_id']}: {name} identity mismatch")


def terminal_marker(reader: AwsReader, keys: set[str], launch: Json) -> Json | None:
    if {"_DONE", "_FAILED"} <= keys:
        return {
            "state": "CONFLICT",
            "reason": "both_terminal_markers",
            "markers": {name: reader.read(name) for name in ("_DONE", "_FAILED")},
        }
    for name, state in (("_FAILED", "FAILED"), ("_DONE", "DONE")):
        if name not in keys:
            continue
        body = reader.read(name)
        value = (
            object_json(body)
            if body.lstrip().startswith("{")
            else dict(re.findall(r"(?:^|\s)([a-z_][a-z_0-9]*)=([^\s]+)", body))
        )
        validate_identity(value, launch, ("run_id", "requested_engine"))
        return {"state": state, "reason": value.get("reason", "terminal_marker"), "marker": name}
    return None


def observe(reader: AwsReader, launch: Json, now: float, stale_seconds: float) -> Json:
    keys = reader.keys()
    terminal = terminal_marker(reader, keys, launch)
    if terminal is not None:
        return terminal
    instance = reader.instance()
    instance_state = "gone" if instance is None else instance["State"]["Name"]
    if instance_state in {"terminated", "shutting-down", "gone"}:
        # A final upload may race the first listing and termination observation.
        terminal = terminal_marker(reader, reader.keys(), launch)
        if terminal is not None:
            return terminal
        requests = reader.spot_requests()
        reasons = [str(row.get("Status", {}).get("Code", "unknown")) for row in requests]
        return {
            "state": "LOST",
            "reason": "no_terminal_marker",
            "instance_state": instance_state,
            "instance_reason": (instance or {}).get("StateReason", {}),
            "spot_status": reasons,
        }
    detail: Json = {"instance_state": instance_state}
    updated_at = finite_number(launch["launched_at"], "launched_at")
    if "heartbeat.json" in keys:
        heartbeat = object_json(reader.read("heartbeat.json"))
        validate_identity(heartbeat, launch, ("run_id", "instance_id"))
        updated_at = finite_number(heartbeat.get("updated_at"), "heartbeat updated_at")
        detail.update(
            {name: heartbeat.get(name) for name in ("phase", "elapsed_seconds", "log_size_bytes")}
        )
    else:
        detail["reason"] = "heartbeat_missing"
    age = max(0.0, now - updated_at)
    detail.update(
        state="STALLED" if age > stale_seconds else "RUNNING", heartbeat_age_seconds=round(age, 1)
    )
    return detail


def monitor(args: argparse.Namespace) -> int:
    launches = read_launches(args.launches)
    started = time.monotonic()
    deadline = started + args.max_wait_seconds
    previous: dict[str, str] = {}
    settled: dict[str, Json] = {}
    while True:
        snapshot: list[Json] = []
        for launch in launches:
            detail = settled.get(launch["instance_id"])
            if detail is None:
                reader = AwsReader(launch, args.request_timeout, deadline)
                try:
                    detail = observe(reader, launch, time.time(), args.stale_seconds)
                except (ValueError, OSError, KeyError, TypeError, subprocess.TimeoutExpired) as exc:
                    detail = {"state": "ERROR", "reason": str(exc)}
                if detail["state"] in TERMINAL:
                    settled[launch["instance_id"]] = detail
            row = {"instance_id": launch["instance_id"], "s3_prefix": launch["s3_prefix"], **detail}
            snapshot.append(row)
            signature = json.dumps(detail, sort_keys=True)
            if previous.get(launch["instance_id"]) != signature:
                print(
                    f"{launch['instance_id']} {detail['state']} " + json.dumps(row, sort_keys=True),
                    flush=True,
                )
                previous[launch["instance_id"]] = signature
        if args.output:
            args.output.write_text(json.dumps(snapshot, indent=2, sort_keys=True) + "\n")
        terminal = all(row["state"] in TERMINAL for row in snapshot)
        expired = time.monotonic() - started >= args.max_wait_seconds
        if terminal:
            return 0 if all(row["state"] == "DONE" for row in snapshot) else 1
        if expired:
            print("MONITOR_TIMEOUT: Traps instances remain nonterminal", file=sys.stderr)
            return 2
        if args.once:
            return 2 if any(row["state"] == "ERROR" for row in snapshot) else 1
        time.sleep(max(0, min(args.poll_seconds, deadline - time.monotonic())))


def positive(value: str) -> float:
    number = float(value)
    if not math.isfinite(number) or number <= 0:
        raise argparse.ArgumentTypeError("must be positive and finite")
    return number


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--launches", type=Path, required=True)
    parser.add_argument("--stale-seconds", type=positive, default=360)
    parser.add_argument("--request-timeout", type=positive, default=15)
    parser.add_argument("--poll-seconds", type=positive, default=30)
    parser.add_argument("--max-wait-seconds", type=positive, default=22200)
    parser.add_argument("--output", type=Path)
    parser.add_argument("--once", action="store_true")
    try:
        return monitor(parser.parse_args())
    except (ValueError, OSError, subprocess.TimeoutExpired) as exc:
        print(f"ERROR: {exc}", file=sys.stderr)
        return 2


if __name__ == "__main__":
    raise SystemExit(main())
