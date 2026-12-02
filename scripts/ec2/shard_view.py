#!/usr/bin/env python3
"""Shard viewers: prefer SSH over SSM, with durable S3 fallback and markers."""

from __future__ import annotations

import argparse
import ast
import base64
import codecs
import contextlib
import hashlib
import importlib
import io
import json
import math
import os
import queue
import re
import shlex
import shutil
import signal
import subprocess
import sys
import tempfile
import threading
import time
from datetime import datetime
from pathlib import Path, PurePosixPath
from typing import Any

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT))
try:
    report_corpus = importlib.import_module("scripts.audit.public_report_corpus")
    shard_marker_message = report_corpus.shard_marker_message
    metricguard = importlib.import_module("metricguard")
    assert Path(metricguard.__file__).resolve().is_relative_to(ROOT)
    render_dashboard = importlib.import_module("metricguard.ux.ui_state").render_dashboard
except Exception as exc:  # noqa: BLE001 - import/bootstrap failures are viewer crashes too
    print(f"ERROR: shard viewer: {type(exc).__name__}: {exc}", file=sys.stderr)
    raise SystemExit(3) from exc

# Paths on the Linux shard, independent of the viewer host's TMPDIR.
REMOTE_GUARD = PurePosixPath("/", "tmp", "mg_guard")

ANSI = re.compile(
    r"\x1b\[[0-?]*[ -/]*[@-~]|\x1b\][^\x07]*?(?:\x07|\x1b\\)|\x1b[()][0-9A-Za-z]|\x1b[78c]"
)
SGR = re.compile(r"\x1b\[[0-9;]*m")
TERMINAL_CONTROL = re.compile(ANSI.pattern + r"|[\x00-\x08\x0b-\x1f\x7f-\x9f]")
BANNER = re.compile(r"\[(\d+)/(\d+)\]\s+Scanning:\s+(\S+)")
PROGRESS = re.compile(r"\b(?:SCAN_PROGRESS|SCAN_PHASE_PROGRESS|SCAN_PHASE)\b")
MACHINE_RECORD = re.compile(
    r"^SCAN_(?:PROGRESS|PHASE(?:_PROGRESS)?|(?:PRESCAN|TASK|CLASSIFY)(?:_[A-Z0-9]+)*|"
    r"WRAPPER_(?:HEARTBEAT|PHASE|PROCESS))(?=\s|$)"
)
CHATTER = re.compile(
    r"^(?:Completed [0-9.]+ [A-Za-z]+/[0-9.]+ [A-Za-z]+ .*remaining\r? ?upload: .*|upload: .+ to s3://.+)$"
)
MARKERS = (
    ("_SPOT_INTERRUPTED", 4), ("_UPLOAD_FAILED", 1), ("_FAILED", 1), ("_DONE", 0),
    (report_corpus.MIXED_MARKER, 5),
)
# Clock-only changes in a worker heartbeat are not evidence of completed work.
_VOLATILE_PROGRESS = re.compile(
    r"\b(?:timestamp|eta|phase_elapsed_s|elapsed_seconds|elapsed_s|elapsed)=(?:'[^']*'|\"[^\"]*\"|\S+)"
    r"|\b(?:delta|total)=[0-9.]+s\b"
)


def progress_signature(line: str) -> str:
    return " ".join(_VOLATILE_PROGRESS.sub("", line).split())


def clean(text: str, *, preserve_sgr: bool = False) -> str:
    if preserve_sgr:
        # Retain styles from the canonical log, never remote cursor commands,
        # OSC (including hyperlinks), or other terminal control characters.
        return TERMINAL_CONTROL.sub(lambda match: match[0] if SGR.fullmatch(match[0]) else "", text)
    return ANSI.sub("", text).replace("\x00", "").replace("\r", "")


def mapping(data: bytes | None) -> dict[str, Any]:
    try:
        value = json.loads(data or b"null")
        return value if isinstance(value, dict) else {}
    except (ValueError, UnicodeError):
        return {}


def history_log_key(version: tuple[str, int, int], offset: int) -> str:
    return f"attempt-{version[2]}-{version[1]}.{offset}.scan_log"


def log_window(data: bytes, pointer: dict[str, Any], offset: int, key: str) -> bytes:
    return json.dumps({
        "schema_version": "metricguard.log_window.v1",
        "metadata": {"repo": pointer["repo"], "attempt_identity": pointer["attempt_identity"],
                     "offset": offset, "log_key": key, "sha256": hashlib.sha256(data).hexdigest()},
        "data_base64": base64.b64encode(data).decode("ascii"),
    }, sort_keys=True).encode()


class ObjectCache:
    """One S3 inventory per poll; fetch changed sidecars and log byte ranges only."""

    def __init__(self, prefix: str, region: str) -> None:
        self.bucket, self.prefix = prefix.removeprefix("s3://").split("/", 1)
        self.prefix += "/"
        self.region = region
        self.objects: dict[str, Any] = {}
        self.data: dict[str, bytes] = {}
        self.seen: dict[str, Any] = {}
        self.inventory_error = ""

    def run(self, args: list[str]) -> subprocess.CompletedProcess[bytes] | None:
        try:
            return subprocess.run(
                [
                    "aws",
                    *args,
                    "--region",
                    self.region,
                    "--cli-connect-timeout",
                    "3",
                    "--cli-read-timeout",
                    "5",
                ],
                capture_output=True,
                timeout=12,
                check=False,
            )
        except (OSError, subprocess.TimeoutExpired):
            return None

    def poll(self) -> bool:
        result = self.run(
            [
                "s3api",
                "list-objects-v2",
                "--bucket",
                self.bucket,
                "--prefix",
                self.prefix,
                "--output",
                "json",
            ]
        )
        if result is None:
            self.inventory_error = "S3 inventory request could not run or timed out"
            return False
        if result.returncode:
            detail = clean(result.stderr.decode(errors="replace"), preserve_sgr=True)
            self.inventory_error = f"S3 inventory failed (exit {result.returncode}): {ANSI.sub('', detail).strip()}"
            return False
        listing = mapping(result.stdout)
        rows = listing.get("Contents", [])
        if not listing or not isinstance(rows, list):
            self.inventory_error = "S3 returned an invalid shard inventory"
            return False
        self.inventory_error = ""
        objects = {
            row["Key"][len(self.prefix) :]: (
                row.get("ETag"),
                row.get("Size"),
                row.get("LastModified"),
            )
            for row in rows
            if isinstance(row, dict)
            and isinstance(row.get("Key"), str)
            and row["Key"].startswith(self.prefix)
            and (
                "/" not in row["Key"][len(self.prefix) :]
                or row["Key"].endswith((".scan_log", "-finished/repo_status.json"))
                or re.fullmatch(
                    r"attempt-[\w.-]+-spot-interrupted/metricguard-shard-[SR][0-9]+-active\.log",
                    row["Key"][len(self.prefix) :],
                )
            )
        }
        changed = objects != self.objects
        self.objects = objects
        return changed

    def get(self, key: str) -> bytes | None:
        stamp = self.objects.get(key)
        if stamp is None:
            self.data.pop(key, None)
            self.seen.pop(key, None)
            return None
        if stamp == self.seen.get(key):
            return self.data.get(key)
        old = self.data.get(key, b"")
        # Append-only wrapper logs use ranges; replacement/rotation falls back
        # to a full read. A same-size ETag change is always a replacement.
        append = key.endswith((".live.log", ".log")) and key in self.seen and stamp[1] > len(old)
        overlap_start = max(0, len(old) - 128)
        with tempfile.NamedTemporaryFile() as output:
            command = ["s3api", "get-object", "--bucket", self.bucket, "--key", self.prefix + key]
            if append:
                command += ["--range", f"bytes={overlap_start}-"]
            command += [output.name]
            result = self.run(command)
            if result is None or result.returncode:
                if key == "_LAUNCH" or key in dict(MARKERS):
                    return None  # A failed read cannot authorize an old outcome.
                return self.data.get(key)
            response = mapping(result.stdout)
            if response.get("ETag") and response["ETag"] != stamp[0]:
                return None  # The object changed between LIST and GET.
            payload = Path(output.name).read_bytes()
        if append and not payload.startswith(old[overlap_start:]):
            # A replacement can be larger too. Verify an overlap before joining
            # bytes from two generations; retry the full object on rotation.
            self.seen.pop(key, None)
            return self.get(key)
        self.data[key] = old[:overlap_start] + payload if append else payload
        self.seen[key] = stamp
        return self.data[key]

    def scan_pair(
        self, current: tuple[str, int, int] | None = None, *, sequence_base: int = 0,
    ) -> tuple[bytes | None, dict[str, Any]]:
        meta = mapping(self.get("current.scan_log.meta.json"))
        sources = [
            meta,
            mapping(self.get("current_scan_log.json")),
            mapping(self.get("heartbeat.json")),
            mapping(self.get("ui_state.json")),
        ]
        versions = [
            version for value in sources if (version := artifact_attempt(value)) is not None
        ]
        if current is not None:
            versions.append(current)
        if sequence_base:
            versions = [value for value in versions if sequence_base <= value[2] < sequence_base + SEQUENCE_SPAN]
        if versions or "attempt_identity" in meta:
            if versions:
                version = max(versions, key=lambda value: value[2])
                key = bound_log_key(version)
                # Only the active window needs a byte cache. Old attempt
                # objects remain evidence in S3, not 8 MiB each in host RAM.
                for old in list(self.data):
                    if old.startswith("attempt-") and old.endswith(".scan_log") and old != key:
                        self.data.pop(old, None)
                        self.seen.pop(old, None)
                data, owned = self.bound_window(version)
                if data is not None:
                    return data, owned
            # The compatibility object has no atomic position binding. Keep
            # its readable bytes for an unpositioned terminal drain.
            return self.get("current.scan_log"), {"unbound_position": True}
        return self.get("current.scan_log"), meta

    def bound_window(self, version: tuple[str, int, int]) -> tuple[bytes | None, dict[str, Any]]:
        """One attempt's own positioned window, or nothing if torn or foreign."""
        key = bound_log_key(version)
        window = mapping(self.get(key))
        owned = window.get("metadata")
        encoded = window.get("data_base64")
        if (
            window.get("schema_version") == "metricguard.log_window.v1"
            and isinstance(owned, dict)
            and artifact_attempt(owned) == version
            and owned.get("log_key") == key
            and valid_offset(owned) is not None
            and isinstance(encoded, str)
        ):
            try:
                data = base64.b64decode(encoded, validate=True)
            except ValueError:
                data = None  # torn/invalid window retries without retirement
            if coherent_log(data, owned):
                return data, owned
        return None, {}

    def retry_bound_log_pair(
        self, current: tuple[str, int, int]
    ) -> tuple[bytes | None, dict[str, Any]]:
        return self.retry_log_pair(current)

    def retry_log_pair(
        self, current: tuple[str, int, int] | None = None
    ) -> tuple[bytes | None, dict[str, Any]]:
        # A log window can precede its separately published sidecar. Bypass
        # both cache stamps and the attempt's own log object on each retry.
        self.poll()
        for key in list(self.seen):
            if key in (
                "current.scan_log",
                "current.scan_log.meta.json",
                "current_scan_log.json",
                "heartbeat.json",
            ) or (key.startswith("attempt-") and key.endswith(".scan_log")):
                self.seen.pop(key, None)
        return self.scan_pair(current)


def remote_log_path(path: str) -> bool:
    """A scan log on the shard: a canonical report log or a guard-owned attempt log."""
    return (
        path.startswith(("/opt/MetricGuard/Reports/", str(REMOTE_GUARD / "logs") + "/"))
        and path.endswith(".scan_log")
        and ".." not in Path(path).parts
    )


class ShardTransport:
    """Cache reachability for a minute, including failed probes and failed reads."""

    def __init__(self, shard: str, round_name: str, region: str) -> None:
        if not re.fullmatch(r"[SR][1-9][0-9]*", shard):
            raise ValueError(f"invalid shard: {shard}")
        self.round, self.region = round_name, region
        self.shard = shard
        # PATH permits offline stubs; the sibling is used in normal VS Code tasks.
        self.helper = shutil.which("ssh_shard.sh") or str(ROOT / "scripts/ec2/ssh_shard.sh")
        self.next_probe = 0.0
        self.reachable = False
        self.reason = "SSM unavailable"
        self.transport = ""
        self.stop_event: threading.Event | None = None
        # The last versioned scan pointer this viewer read over SSM.
        self.pointer: dict[str, Any] | None = None

    def command(self, *args: str) -> list[str]:
        # OpenSSH joins arguments into a remote shell command. Quote values here.
        return [
            self.helper,
            "--round",
            self.round,
            self.shard[1:],
            *(shlex.quote(arg) for arg in args),
        ]

    def environment(self) -> dict[str, str]:
        # --round skips the helper's mutable current_scan sidecar, including
        # its REGION assignment. Pin both values for every child, also tail -F.
        return os.environ | {"REGION": self.region}

    def read(self, *args: str) -> bytes | None:
        if self.stop_event is not None and self.stop_event.is_set():
            return None
        child = None
        failed = False
        try:
            child = subprocess.Popen(
                self.command(*args),
                stdout=subprocess.PIPE,
                stderr=subprocess.PIPE,
                stdin=subprocess.DEVNULL,
                start_new_session=True,
                env=self.environment(),
            )
            stdout, _ = child.communicate(timeout=8)
        except (OSError, subprocess.TimeoutExpired) as exc:
            failed = True
            self.reason = f"SSM {type(exc).__name__}"
            return None
        finally:
            if child is not None and (failed or child.poll() is None):
                # The helper may still be resolving tags, or SSH may own an
                # aws start-session proxy. Bound the entire process group.
                with contextlib.suppress(ProcessLookupError):
                    os.killpg(child.pid, signal.SIGKILL)
                child.communicate(timeout=1)
        if child.returncode:
            self.reason = f"SSM {'probe' if args == ('true',) else 'read'} exit {child.returncode}"
            return None
        return stdout

    def probe(self) -> bool:
        if self.shard.startswith("R"):
            # The helper's N interface resolves S<N> tags, never R<N>.
            self.reason = "SSH helper resolves canonical S shards only"
            return False
        now = time.monotonic()
        if now >= self.next_probe:
            self.reachable = self.read("true") is not None
            self.next_probe = time.monotonic() + 60
        return self.reachable

    def report(self, transport: str) -> None:
        if transport != self.transport:
            suffix = f" ({self.reason})" if transport == "s3" else ""
            print(f"{self.shard}: transport={transport}{suffix}", file=sys.stderr, flush=True)
            self.transport = transport

    def snapshot(self) -> dict[str, bytes] | None:
        data = self.current_snapshot()
        if data is None:
            return None
        pointer = mapping(data.get("current_scan_log.json"))
        previous, current = self.pointer, artifact_attempt(pointer)
        if (
            current is None or not remote_log_path(str(pointer.get("path", "")))
            or "repo" not in pointer or "started_at" not in pointer
        ):
            return data
        version = artifact_attempt(previous) if previous is not None else None
        if version is not None and current[2] <= version[2]:
            return data  # The same scan, or a stale read of an earlier one.
        self.pointer = pointer
        if previous is None or version is None or not remote_log_path(str(previous.get("path", ""))):
            return data
        # The shard wrapper moves its pointer only after the scan exits. Read
        # that scan's own retained log once, so its last bytes, written after
        # the previous poll, can precede its successor's on screen.
        earlier = self.read("cat", str(previous["path"]))
        if earlier is None:
            return data
        limit = 8 * 1024 * 1024
        offset = max(0, len(earlier) - limit)
        for start in range(0, offset, limit):
            key = history_log_key(version, start)
            data[key] = log_window(earlier[start:start + limit], previous, start, key)
        data["predecessor.scan_log"] = earlier[offset:]
        data["predecessor.scan_log.meta.json"] = json.dumps({
            "repo": previous["repo"], "started_at": previous["started_at"],
            "attempt_identity": previous["attempt_identity"], "log_key": bound_log_key(version),
            "offset": offset, "total_bytes": len(earlier), "limit_bytes": limit,
            "sha256": hashlib.sha256(earlier[offset:]).hexdigest(),
        }, sort_keys=True).encode()
        return data

    def current_snapshot(self) -> dict[str, bytes] | None:
        data = {}
        for key, path in (
            ("ui_state.json", str(REMOTE_GUARD / "ui_state.json")),
            ("current_scan_log.json", str(REMOTE_GUARD / "current_scan_log.json")),
        ):
            payload = self.read("cat", path)
            if payload is None:
                if key == "ui_state.json":
                    continue
                self.reachable = False
                return None
            data[key] = payload
        pointer = mapping(data["current_scan_log.json"])
        if "attempt_identity" not in pointer:
            data.pop("current_scan_log.json")  # legacy uploader publishes only metadata
        path = str(pointer.get("path", ""))
        if (
            not remote_log_path(path)
            or "repo" not in pointer
            or "started_at" not in pointer
        ):
            self.reason, self.reachable = "invalid current scan log pointer", False
            return None
        log = self.read("cat", path)
        if log is None:
            # The valid pointer already observed a successor. Preserve that
            # signal even when its file is not readable yet; falling back to
            # an older S3 pair must not bring back the predecessor's frame.
            self.reachable = False
            meta = {"repo": pointer["repo"], "started_at": pointer["started_at"]}
        else:
            # Match live_scan_uploader.py's exact payload and metadata contract.
            limit = 8 * 1024 * 1024
            offset = max(0, len(log) - limit)
            data["current.scan_log"] = log[offset:]
            if (version := artifact_attempt(pointer)) is not None:
                for start in range(0, offset, limit):
                    key = history_log_key(version, start)
                    data[key] = log_window(log[start:start + limit], pointer, start, key)
            meta = {
                "repo": pointer["repo"],
                "started_at": pointer["started_at"],
                "offset": offset,
                "total_bytes": len(log),
                "limit_bytes": limit,
                "sha256": hashlib.sha256(log[offset:]).hexdigest(),
            }
        if "attempt_identity" in pointer:
            if artifact_attempt(pointer) is None:
                return data  # torn/malformed identity is retried, never downgraded
            after = mapping(self.read("cat", str(REMOTE_GUARD / "current_scan_log.json")))
            if after != pointer:
                data.pop("current.scan_log", None)
                if artifact_attempt(after) is not None:
                    pointer = after
                    data["current_scan_log.json"] = json.dumps(after).encode()
                meta = {"repo": pointer["repo"], "started_at": pointer["started_at"]}
            meta["attempt_identity"] = pointer["attempt_identity"]
            version = artifact_attempt(pointer)
            assert version is not None
            meta["log_key"] = bound_log_key(version)
            if "current.scan_log" in data:
                data[meta["log_key"]] = json.dumps(
                    {
                        "schema_version": "metricguard.log_window.v1",
                        "metadata": meta,
                        "data_base64": base64.b64encode(data["current.scan_log"]).decode("ascii"),
                    },
                    sort_keys=True,
                ).encode()
        data["current.scan_log.meta.json"] = json.dumps(meta, sort_keys=True).encode()
        # These sidecars may not exist until the first heartbeat/slow task.
        for key, path in (
            ("scan_task_slow_census.jsonl", "/opt/MetricGuard/scan_task_slow_census.jsonl"),
            ("heartbeat.json", str(REMOTE_GUARD / "heartbeat.json")),
            ("repo_status.json", str(REMOTE_GUARD / "repo_status.json")),
        ):
            payload = self.read("cat", path)
            if payload is not None:
                data[key] = payload
        return data


def stop_child(child: subprocess.Popen[bytes] | None) -> None:
    if child is not None:
        with contextlib.suppress(ProcessLookupError):
            os.killpg(child.pid, signal.SIGTERM)
        try:
            child.wait(timeout=2)
        except subprocess.TimeoutExpired:
            with contextlib.suppress(ProcessLookupError):
                os.killpg(child.pid, signal.SIGKILL)
            child.wait(timeout=2)


def tail_wrapper(
    args: argparse.Namespace, cache: ObjectCache, transport: ShardTransport,
    *, scan_terminal: bool = False,
) -> int:
    """Serialize wrapper events, canonical scan bytes and progress observations."""
    events: queue.Queue[Any] = queue.Queue()
    stopped = threading.Event()
    transport.stop_event = stopped
    renderer = None
    child = None
    workers: list[threading.Thread] = []
    wrapper_delta = LogDelta()
    terminal_view = ScanTerminal() if scan_terminal else None
    launch = ScanLaunch()
    scan = ScanLines(
        os.environ.get("MG_TAIL_FILTER", "all"),
        prefix=terminal_view is None,
        preserve_sgr=terminal_view is not None and terminal_view.interactive,
        collect_progress=terminal_view is not None and terminal_view.interactive,
    )
    received = b""
    last_activity = time.monotonic()
    missing_seconds = float(os.environ.get("MG_TAIL_MISSING_MARKER_SECONDS", "900"))
    missing_polls = 0
    previous: Any = None
    line_open = False
    wrapper_wait: tuple[Any, float] | None = None
    rolling_key = f"shard-{args.shard}.live.log"

    def finish_renderer() -> None:
        nonlocal renderer
        if renderer is None:
            return
        if renderer.stdin is not None:
            renderer.stdin.close()
        # EOF must drain every accepted line, including an 8 MiB catch-up.
        # Wait for stdout and cursor cleanup before publishing diagnostics.
        code = renderer.wait()
        renderer = None
        if code:
            raise RuntimeError(f"tail renderer exit {code}")

    def wrapper_reader() -> None:
        assert child is not None and child.stdout is not None
        try:
            while chunk := child.stdout.read1(65536):
                events.put(("wrapper", chunk))
            events.put(("disconnect", child.wait()))
        except OSError as exc:
            events.put(("error", exc))

    def poller() -> None:
        last_error = ""
        try:
            while not stopped.is_set():
                cache.poll()
                inventory_error = getattr(cache, "inventory_error", "")
                if terminal_view is not None and inventory_error and inventory_error != last_error:
                    events.put(("diagnostic", inventory_error))
                last_error = inventory_error
                if stopped.is_set():
                    return
                direct = transport.snapshot() if transport.probe() else None
                transport.report("ssm" if direct is not None else "s3")
                data = (
                    direct
                    if direct is not None
                    else {
                        key: cache.get(key)
                        for key in (
                            "current.scan_log",
                            "current_scan_log.json",
                            "current.scan_log.meta.json",
                            "heartbeat.json",
                            "ui_state.json",
                        )
                    }
                )
                if not scan_terminal and direct is None and hasattr(cache, "scan_pair"):
                    log, meta = cache.scan_pair(scan.stream.version)
                    data["current.scan_log"] = log
                    data["current.scan_log.meta.json"] = json.dumps(meta).encode()
                if terminal_view is not None and direct is not None:
                    data["stored_ui_state"] = cache.get("ui_state.json")
                wrapper = None
                if not scan_terminal and (child is None or child.poll() is not None):
                    wrapper = cache.get(rolling_key)
                    if wrapper is None:
                        wrapper = cache.get(f"shard-{args.shard}.log")
                inventory = dict(cache.objects)
                marker_bodies = {name: cache.get(name) for name, _ in MARKERS if name in inventory}
                acknowledged = threading.Event()
                events.put(
                    ("poll", (data, direct is not None, wrapper, inventory, marker_bodies, acknowledged))
                )
                # The queue owns acceptance order. Do not mutate the cache
                # while its captured observation is being matched/refetched.
                while not stopped.is_set() and not acknowledged.wait(0.05):
                    pass
                if stopped.wait(args.poll):
                    return
        except Exception as exc:  # noqa: BLE001 - propagate worker failure to viewer crash exit
            events.put(("error", exc))

    try:
        if terminal_view is None and sys.stdout.isatty():
            renderer = subprocess.Popen(
                [
                    sys.executable,
                    str(ROOT / "scripts/ec2/tail_progress_renderer.py"),
                    "--shard",
                    args.shard,
                ],
                stdin=subprocess.PIPE,
                start_new_session=True,
            )

        def emit(text: str) -> None:
            nonlocal line_open
            if terminal_view is not None:
                text = operator_log(text, scan.filter)
            if text:
                line_open = not text.endswith("\n")
            if terminal_view is not None:
                terminal_view.write_wrapper(text)
            elif renderer is not None and renderer.stdin is not None:
                renderer.stdin.write(text.encode())
                renderer.stdin.flush()
            else:
                sys.stdout.write(text)
                sys.stdout.flush()

        def emit_scan(
            text: str, state: dict[str, Any], records: list[str], *, finished: bool,
            attempt: tuple[str, str] | None = None,
        ) -> None:
            nonlocal line_open
            if terminal_view is not None:
                text = operator_log(text, scan.filter)
            # Close the visible line on its own stream after byte reconciliation.
            if finished and text and not text.endswith("\n"):
                text += "\n"
            if terminal_view is None:
                emit(text)
            else:
                terminal_view.present(state, attempt or scan.stream.key, text, records, finished=finished)
                if text and not terminal_view.interactive:
                    line_open = not text.endswith("\n")

        def emit_wrapper(data: bytes, *, final: bool = False) -> bool:
            previous = wrapper_delta.previous
            if scan_terminal and not data.startswith(previous):
                if not previous.startswith(data):
                    return False
                # The stored boundary can precede shutdown chatter already
                # seen on the live stream. Drain only its remaining bytes.
                if final:
                    emitted = len(previous) - len(wrapper_delta.pending)
                    wrapper_delta.pending = wrapper_delta.pending[:max(0, len(data) - emitted)]
            emit(filter_lines(wrapper_delta.feed(data, "wrapper", final=final), scan.filter))
            return True

        if transport.probe():
            transport.report("ssm")
            child = subprocess.Popen(
                transport.command(
                    "sudo",
                    "tail",
                    "-n",
                    "+1",
                    "-F",
                    f"/var/log/metricguard-shard-{args.shard}-active.log",
                ),
                stdin=subprocess.DEVNULL,
                stdout=subprocess.PIPE,
                start_new_session=True,
                env=os.environ | {"REGION": args.region},
            )
            workers.append(threading.Thread(target=wrapper_reader, daemon=True))
            workers[-1].start()
        workers.append(threading.Thread(target=poller, daemon=True))
        workers[-1].start()
        while True:
            try:
                kind, payload = events.get(timeout=1)
            except queue.Empty:
                if renderer is not None and renderer.poll() is not None:
                    raise RuntimeError("tail renderer exited while streaming") from None
                if terminal_view is not None:
                    terminal_view.refresh_width()
                continue
            if renderer is not None and renderer.poll() is not None:
                raise RuntimeError("tail renderer exited while streaming")
            if kind == "error":
                raise payload
            if kind == "diagnostic":
                print(f"ERROR: {args.shard}: {payload}", file=sys.stderr, flush=True)
                continue
            if kind == "disconnect":
                transport.reason = f"SSM tail exit {payload}"
                transport.reachable = False
                continue
            if kind == "wrapper":
                if not scan_terminal or launch.ssm_wrapper:
                    received += payload
                    if not scan_terminal or launch.ready:
                        emit_wrapper(received)
                        last_activity = time.monotonic()
                continue
            data, direct, wrapper, inventory, marker_bodies, acknowledged = payload
            earlier_source: dict[str, bytes] | None = data if direct else None
            earlier_log = data.pop("predecessor.scan_log", None) if direct else None
            earlier_meta = mapping(data.pop("predecessor.scan_log.meta.json", None)) if direct else {}
            if scan_terminal:
                if launch.sync(cache):
                    assert terminal_view is not None
                    transport.pointer = None
                    terminal_view.retire_launch()
                    if not scan.stream.require_identity:
                        # Close a partial line already accepted on the legacy rail.
                        emit(scan.format(scan.delta.flush()))
                    scan.reset_launch()
                    wrapper_delta = LogDelta()
                    received = b""
                    wrapper_wait = None
                    for key in (rolling_key, f"shard-{args.shard}.log"):
                        cache.seen.pop(key, None)
                        cache.data.pop(key, None)
                if not launch.ssm_wrapper:
                    received = b""
                scan.stream.sequence_base = launch_base(launch.fields)
                scan.stream.require_identity = launch.recovery or launch.fields.get("report_set") == "1"
                if launch.ready:
                    if not direct or not scan.stream.owns(mapping(data.get("current.scan_log.meta.json"))):
                        log, meta = cache.scan_pair(scan.stream.version, sequence_base=scan.stream.sequence_base)
                        data = {
                            "current.scan_log": log,
                            "current.scan_log.meta.json": json.dumps(meta).encode(),
                            **{key: cache.get(key) for key in (
                                "current_scan_log.json", "heartbeat.json", "ui_state.json",
                            )},
                        }
                        shown = scan.stream.displayed_versions.get(scan.delta.identity)
                        successor = artifact_attempt(meta)
                        if (
                            earlier_log is None and shown is not None and successor is not None
                            and successor[2] > shown[2] and hasattr(cache, "bound_window")
                        ):
                            # The retiring attempt's own window, read once more
                            # before any byte of its successor is accepted.
                            earlier_log, earlier_meta = cache.bound_window(shown)
                            earlier_source = None
                    if launch.ssm_wrapper and child is not None and child.poll() is None:
                        wrapper = received
                    else:
                        wrapper = launch.wrapper_snapshot(cache, rolling_key)
                        if wrapper is None and not launch.fields:
                            wrapper = launch.wrapper_snapshot(cache, f"shard-{args.shard}.log")
                else:
                    data = {}
            signature = (data, wrapper, inventory)
            if signature != previous:
                last_activity = time.monotonic()
                previous = signature
            if wrapper is not None and not scan_terminal:
                emit_wrapper(wrapper)
            log, meta = (
                data.get("current.scan_log"),
                mapping(data.get("current.scan_log.meta.json")),
            )
            if not scan_terminal or launch.ready:
                scan.stream.observe(
                    meta,
                    mapping(data.get("heartbeat.json")),
                    mapping(data.get("ui_state.json")),
                    pointer=mapping(data.get("current_scan_log.json")),
                    stored_state=mapping(data.get("stored_ui_state")) if terminal_view is not None else None,
                )
            earlier_text = ""
            if (
                earlier_log is not None and (not scan_terminal or launch.ready)
                and artifact_attempt(earlier_meta) is not None
                and scan.delta.identity == attempt_identity(attempt_key(earlier_meta))
            ):
                # Only the retiring scan's still-open byte rail may extend, and
                # only before its successor's bytes are accepted.
                earlier_text = scan.feed_ordered(cache, earlier_log, earlier_meta, direct=earlier_source)
            terminal = (
                scan.stream.terminal(cache, inventory=inventory, bodies=marker_bodies)
                if not scan_terminal or launch.ready else None
            )
            final_wrapper, wrapper_required = None, False
            if terminal is not None and scan_terminal:
                final_wrapper, wrapper_required = completed_wrapper(cache, launch, scan.stream, args.shard)
                if final_wrapper is None and wrapper_required:
                    now = time.monotonic()
                    revision = (terminal[0], inventory[terminal[0]], inventory.get("_LAUNCH"))
                    if wrapper_wait is None or wrapper_wait[0] != revision:
                        wrapper_wait = (revision, now)
                    if now - wrapper_wait[1] < min(missing_seconds, 2 * args.poll):
                        terminal = None
            if scan_terminal and wrapper is not None and (
                terminal is None or (final_wrapper is None and not wrapper_required)
            ):
                emit_wrapper(wrapper)
            observed_workers = []
            if terminal is not None:
                # Reconcile in queue order: all preceding observations must be
                # accepted/retired before a terminal retry can replace bytes.
                if scan_terminal and not scan.stream.owns(meta):
                    log, meta = None, {}
                live_log, live_meta = log, meta
                log, meta = terminal_log_pair(cache, log, meta, scan.stream)
                scan.stream.match(meta, advance=True)
                terminal = scan.stream.terminal(cache, inventory=inventory, bodies=marker_bodies)
                if scan_terminal and (
                    cache.inventory_error or cache.objects.get("_LAUNCH") != inventory.get("_LAUNCH")
                    or any(cache.objects.get(name) != inventory.get(name) for name, _ in MARKERS)
                ):
                    terminal = None
                    launch.ready = False
                if terminal is None:
                    log, meta = None, {}
                elif scan_terminal and meta.get("final_receipt"):
                    if scan.delta.identity != attempt_identity(attempt_key(meta)):
                        print(
                            f"Showing the verified final scan log for {meta['repo']}.",
                            file=sys.stderr, flush=True,
                        )
                    observed_workers = scan.terminal_worker_records(live_log, live_meta, log, meta)
            text = earlier_text + scan.feed_ordered(cache, log, meta, direct=data, final=terminal is not None)
            frame = scan.stream.shown_frame if not scan_terminal or launch.ready else {}
            emit_scan(text, frame, scan.live_records + observed_workers, finished=terminal is not None)
            if terminal is not None:
                # Finish bytes already delivered by SSH before publishing status.
                stop_child(child)
                for worker in workers[:1] if child is not None else []:
                    worker.join(timeout=2)
                while not events.empty():
                    event, chunk = events.get_nowait()
                    if event == "wrapper" and (not scan_terminal or launch.ssm_wrapper):
                        received += chunk
                        if not scan_terminal:
                            emit_wrapper(received)
                name, code = terminal
                # Earlier repositories of this launch complete from their
                # committed logs, oldest first, before the wrapper's suffix.
                for repo, history in settle_earlier_histories(cache, scan, args.shard):
                    emit_scan(scan.history_block(repo, history), {}, [], finished=True,
                              attempt=(repo, "completed-history"))
                if scan_terminal:
                    if final_wrapper is None:
                        if not wrapper_required:
                            fallback = received if launch.ssm_wrapper and child is not None else wrapper
                            if fallback is not None:
                                emit_wrapper(fallback)
                    elif not emit_wrapper(final_wrapper, final=True):
                        wrapper_required = True
                        final_wrapper = None
                    if wrapper_required and final_wrapper is None:
                        print(
                            f"ERROR: {args.shard}: completed wrapper log unavailable or inconsistent.",
                            file=sys.stderr, flush=True,
                        )
                        if code in (0, 5):
                            return 2
                emit(filter_lines(wrapper_delta.flush(), scan.filter))
                bad_completion = code == 0 and scan.stream.coverage_status == "unavailable"
                if line_open:
                    emit("\n")
                if not bad_completion:
                    emit(f"{args.shard}: {scan.stream.terminal_description(name)}\n")
                finish_renderer()
                return scan.stream.terminal_exit(
                    code, scan_mode=scan_terminal, shard=args.shard if scan_terminal and bad_completion else "",
                )
            unreadable = scan.stream.expired_terminal_read(cache, missing_seconds)
            quiet = time.monotonic() - last_activity >= missing_seconds
            missing_polls = missing_polls + 1 if quiet else 0
            if unreadable or missing_polls >= 3:
                if not scan_terminal or launch.ready:
                    emit(filter_lines(wrapper_delta.flush(), scan.filter))
                    emit_scan(scan.finish(), {}, [], finished=True)
                else:
                    assert terminal_view is not None
                    terminal_view.retire_launch()
                    if not scan.stream.require_identity:
                        emit(scan.format(scan.delta.flush()))
                if line_open:
                    emit("\n")
                finish_renderer()
                print(
                    terminal_read_error(args.shard, unreadable, missing_seconds) if unreadable else
                    f"ERROR: {args.shard}: ended without a terminal S3 marker (status unavailable).",
                    file=sys.stderr,
                )
                return 2
            acknowledged.set()
    finally:
        stopped.set()
        if terminal_view is not None:
            terminal_view.close()
            terminal_view.write_scan_text("", {}, finished=True)
        stop_child(child)
        for worker in workers:
            worker.join(timeout=15)
        finish_renderer()


def stacks(cache: ObjectCache, transport: ShardTransport) -> int:
    """View the latest sample for the running repository, without requesting one."""
    reachable = transport.probe()
    pointer = (
        mapping(transport.read("cat", str(REMOTE_GUARD / "current_scan_log.json")))
        if reachable
        else {}
    )
    cache.poll()
    heartbeat = mapping(cache.get("heartbeat.json"))
    meta = mapping(cache.get("current.scan_log.meta.json"))
    repo = str(pointer.get("repo") or heartbeat.get("repo") or meta.get("repo", ""))
    if not re.fullmatch(r"[A-Za-z0-9_][A-Za-z0-9_.-]*", repo):
        print("ERROR: running repository unavailable", file=sys.stderr)
        return 2
    key = f"{repo}.python-stacks.txt"
    data = transport.read("sudo", "cat", str(REMOTE_GUARD / key)) if reachable else None
    if data is not None:
        transport.report("ssm")
    else:
        transport.report("s3")
        data = cache.get(key)
    if data is None:
        print(f"ERROR: stack sample unavailable for {repo}", file=sys.stderr)
        return 2
    sys.stdout.buffer.write(data)
    return 0


class LogDelta:
    """Track attempt watermarks and observed rotation windows across transports.

    Retired attempts never become current again. Within the current attempt,
    conflicting absolute-byte overlaps identify rotations; keep their windows
    until the attempt ends so an older upload cannot rotate the stream back.
    This compares byte positions, never sets of line contents.
    """

    def __init__(self, *, preserve_sgr: bool = False) -> None:
        self.preserve_sgr = preserve_sgr
        self.identity = ""
        self.previous = b""
        self.head = b""
        self.offset = 0
        self.end = 0
        self.pending = b""
        self.decoder = codecs.getincrementaldecoder("utf-8")("replace")
        self.deferred: dict[int, bytes] = {}
        self.gapped = False
        # Session-wide loss survives every attempt/generation watermark reset.
        self.coverage_lost = False
        self.transcript_replaced = False
        self.transcript_digest = hashlib.sha256()
        self.accepted_ranges: list[tuple[int, int]] = []
        self.accepted_chunks: list[tuple[int, int, bytes]] = []
        self.retired_identities: set[str] = set()
        self.snapshots: set[tuple[int, int, bytes]] = set()
        self.retired_windows: list[tuple[bytes, int, bytes, set[tuple[int, int, bytes]]]] = []
        self.retired_attempt_windows: list[
            tuple[bytes, int, bytes, set[tuple[int, int, bytes]]]
        ] = []
        # Per retired attempt: displayed byte count, SHA-256 of those bytes,
        # and whether they are one gap-free, rotation-free prefix of its log.
        self.histories: dict[str, tuple[int, str, bool]] = {}

    def history(self, identity: str) -> tuple[int, str, bool] | None:
        """What this session displayed of an attempt's log, from byte zero."""
        if identity == self.identity:
            intact = not (self.gapped or self.deferred or self.retired_windows or self.pending)
            return self.end, self.transcript_digest.hexdigest(), intact
        return self.histories.get(identity)

    @staticmethod
    def matches(
        data: bytes, offset: int, previous: bytes, previous_offset: int, head: bytes
    ) -> bool | None:
        """True/False for known absolute overlaps, None for a disjoint window."""
        matched = False
        for known, start in ((previous, previous_offset), (head, 0)):
            left, right = max(offset, start), min(offset + len(data), start + len(known))
            if left < right:
                if data[left - offset : right - offset] != known[left - start : right - start]:
                    return False
                matched = True
        return True if matched else None

    def flush(self) -> str:
        text, self.pending = self.pending, b""
        decoded = self.decoder.decode(text, final=True)
        self.decoder.reset()
        return clean(decoded, preserve_sgr=self.preserve_sgr) + (
            "\n" if decoded and not decoded.endswith("\n") else ""
        )

    def finish_gaps(self) -> str:
        """Retained bytes are a disclosed partial transcript, never completion."""
        text = self.flush()
        for offset, data in sorted(self.deferred.items()):
            if offset > self.end:
                self.gapped = True
                self.coverage_lost = True
                text += f"[log bytes {self.end}..{offset} unavailable: live upload retains the last 8 MiB]\n"
                self.end = offset
            text += self.feed(data, self.identity, offset, final=True)
        self.deferred.clear()
        return text

    def terminal_offset(self, data: bytes, offset: int | None) -> tuple[bool, int | None]:
        """Locate unverified bytes in observed windows before the final drain.

        A torn sidecar cannot establish an offset alone. Preserve it when its
        overlap agrees with an observed window; exact snapshot hashes also
        identify retired uploads whose sidecar is missing altogether.
        """
        if (
            offset is not None
            and self.matches(data, offset, self.previous, self.offset, self.head) is True
        ):
            return False, offset
        if (
            self.previous
            and offset in (None, self.offset)
            and (data.startswith(self.previous) or self.previous.startswith(data))
        ):
            offset = self.offset
        if (
            offset is not None
            and self.matches(data, offset, self.previous, self.offset, self.head) is True
        ):
            return False, offset
        digest = hashlib.sha256(data).digest()
        for previous, start, head, snapshots in (
            *self.retired_windows,
            *self.retired_attempt_windows,
        ):
            if any(
                (offset is None or offset == position) and length == len(data) and digest == sha
                for position, length, sha in snapshots
            ):
                return True, None
            if offset is not None and self.matches(data, offset, previous, start, head) is True:
                return True, None
        # Without a matching observed window the sidecar's position is unproved.
        return False, None

    def feed(
        self, data: bytes, identity: str, offset: int | None = None, *, final: bool = False
    ) -> str:
        prefix = ""
        if identity != self.identity:
            if identity in self.retired_identities:
                return self.flush() if final else ""
            prefix = self.finish_gaps()
            if self.identity:
                # finish_gaps() has drained pending and deferred bytes.
                self.histories[self.identity] = (
                    self.end, self.transcript_digest.hexdigest(),
                    not (self.gapped or self.retired_windows),
                )
                self.retired_identities.add(self.identity)
                # Retain position-bound signatures and small overlap samples,
                # rather than one entire 8 MiB payload per finished repository.
                self.retired_attempt_windows.extend(
                    (previous[:65536], start, head, snapshots)
                    for previous, start, head, snapshots in self.retired_windows
                )
                self.retired_attempt_windows.append(
                    (self.previous[:65536], self.offset, self.head, self.snapshots)
                )
            self.retired_windows = []
            self.snapshots = set()
            self.accepted_ranges = []
            self.accepted_chunks = []
            self.deferred.clear()
            self.gapped = False
            self.transcript_digest = hashlib.sha256()
            self.identity, self.previous, self.head, self.offset, self.end = (
                identity,
                b"",
                b"",
                0,
                0,
            )
        if offset is not None:
            snapshot = (offset, len(data), hashlib.sha256(data).digest())
            current = self.matches(data, offset, self.previous, self.offset, self.head)
            if current is not True and any(
                snapshot in snapshots or self.matches(data, offset, previous, start, head) is True
                for previous, start, head, snapshots in self.retired_windows
            ):
                return prefix + (self.flush() if final else "")
            rotated = current is False
            if rotated:
                prefix += self.finish_gaps()
                self.retired_windows.append((self.previous, self.offset, self.head, self.snapshots))
                self.snapshots = set()
                prefix += self.flush()
                self.previous, self.head, self.offset, self.end = b"", b"", 0, 0
                self.accepted_ranges = []
                self.accepted_chunks = []
                self.deferred.clear()
                self.transcript_replaced = True  # Earlier-generation text stays visible.
                self.gapped = False  # The successor generation starts a fresh byte proof.
                self.transcript_digest = hashlib.sha256()
            if offset == 0 and len(data) > len(self.head):
                self.head = data[:65536]
            if offset + len(data) >= self.offset + len(self.previous):
                self.previous, self.offset = data, offset
            self.snapshots.add(snapshot)
            if offset > self.end:
                # No suffix is decoded or emitted while its prefix is missing.
                # Keep a bounded retained window; canonical/history reads can
                # subsequently recover all omitted bytes in absolute order.
                self.deferred[offset] = data
                while sum(map(len, self.deferred.values())) > 8 * 1024 * 1024 and len(self.deferred) > 1:
                    del self.deferred[min(self.deferred)]
                return prefix + (self.finish_gaps() if final else "")
            additions = [(self.end, data[max(0, self.end - offset):])]
            cursor = self.end + len(additions[0][1])
            for start, held in sorted(self.deferred.items()):
                if start <= cursor:
                    chunk = held[max(0, cursor - start):]
                    additions.append((cursor, chunk))
                    cursor += len(chunk)
            self.deferred = {start: held for start, held in self.deferred.items() if start > cursor}
            for start, chunk in additions:
                if chunk:
                    self.accepted_chunks.append((start, len(chunk), hashlib.sha256(chunk).digest()))
                    self.transcript_digest.update(chunk)
            addition = b"".join(chunk for _, chunk in additions)
            self.end = cursor
            self.accepted_ranges = [(0, self.end)] if self.end else []
        elif data.startswith(self.previous):
            addition = data[len(self.previous) :]
            self.previous = data
        elif self.previous.startswith(data):
            addition = b""
        else:
            # Legacy snapshots without absolute metadata: use the longest
            # suffix/prefix overlap, rather than matching an interior line.
            overlap = min(len(self.previous), len(data), 65536)
            while overlap and self.previous[-overlap:] != data[:overlap]:
                overlap -= 1
            if not overlap:
                prefix += self.flush()
            addition, self.previous = data[overlap:], data
        self.pending += addition
        split = len(self.pending) if final else self.pending.rfind(b"\n") + 1
        emitted, self.pending = self.pending[:split], self.pending[split:]
        decoded = self.decoder.decode(emitted, final=final)
        if final:
            self.decoder.reset()
        return prefix + clean(decoded, preserve_sgr=self.preserve_sgr)


WARNING = re.compile(r"\b(?:WARNING|WARN|ERROR|CRITICAL|FATAL)\b", re.IGNORECASE)
PHASE = re.compile(r"\bSCAN_PHASE(?:_PROGRESS)?\b")


def filter_lines(text: str, mode: str) -> str:
    if mode not in ("errors", "phases"):
        return text
    return "".join(
        line
        for line in text.splitlines(keepends=True)
        if WARNING.search(line) or (mode == "phases" and PHASE.search(line))
    )


def coherent_log(data: bytes | None, meta: dict[str, Any]) -> bool:
    return (
        data is not None
        and bool(meta.get("repo"))
        and ("attempt_identity" not in meta or artifact_attempt(meta) is not None)
        and meta.get("sha256") == hashlib.sha256(data).hexdigest()
    )


def artifact_attempt(value: dict[str, Any]) -> tuple[str, int, int] | None:
    """The producer's immutable identity; clocks and repository names cannot order it."""
    identity = value.get("attempt_identity")
    if not isinstance(identity, dict):
        return None
    repo, attempt, sequence = (identity.get(k) for k in ("repo", "attempt", "sequence"))
    if (
        not isinstance(repo, str)
        or not repo
        or type(attempt) is not int
        or attempt < 1
        or type(sequence) is not int
        or sequence < 1
        or ("repo" in value and value["repo"] != repo)
        or ("target" in value and value["target"] != repo)
    ):
        return None
    return repo, attempt, sequence


def bound_log_key(version: tuple[str, int, int]) -> str:
    """A shard sequence is unique across repositories; retries have their own key."""
    return f"attempt-{version[2]}-{version[1]}.scan_log"


def valid_offset(meta: dict[str, Any]) -> int | None:
    offset = meta.get("offset")
    return offset if type(offset) is int and offset >= 0 else None


def current_dashboard(state: dict[str, Any], meta: dict[str, Any]) -> bool:
    if state.get("target") != meta.get("repo"):
        return False
    if "started_at" not in state or "started_at" not in meta:
        return True  # Older states rely on the paired log's accepted attempt.
    try:
        # UI start is ISO UTC; the log pointer is epoch seconds, written before
        # the scan starts. This also rejects an old frame on a same-repo retry.
        return datetime.fromisoformat(
            state["started_at"].replace("Z", "+00:00")
        ).timestamp() >= float(meta["started_at"])
    except (ValueError, TypeError, AttributeError):
        return False


def attempt_key(meta: dict[str, Any]) -> tuple[str, str]:
    version = artifact_attempt(meta)
    if version is not None:
        return version[0], f"v1:{version[2]}:{version[1]}"
    return str(meta.get("repo") or ""), str(meta.get("started_at", ""))


def attempt_identity(key: tuple[str, str]) -> str:
    return ":".join(key)


def snapshot_time(value: dict[str, Any]) -> float:
    try:
        stamp = datetime.fromisoformat(value["updated_at"].replace("Z", "+00:00"))
        return stamp.timestamp() if stamp.tzinfo is not None else float("-inf")
    except (KeyError, AttributeError, ValueError, OverflowError, OSError):
        return float("-inf")


def terminal_fields(text: str) -> dict[str, str]:
    # Failure messages can contain repeated diagnostics (for example exit=).
    # Only the authoritative identity fields participate in the binding.
    fields = re.findall(
        r"(?:^|\s)(round|shard|attempt|engine|requested_engine|map|sequence_base|report_set)=([^\s]+)",
        text,
    )
    result = dict(fields)
    return result if len(result) == len(fields) else {}


def terminal_launch(raw: bytes | None, prefix: str) -> dict[str, str]:
    if raw is None or not raw.startswith(b"LAUNCH "):
        return {}
    try:
        launch = terminal_fields(raw.decode())
    except UnicodeError:
        return {}
    location = f"{launch.get('round')}/shard-{launch.get('shard')}/"
    if (
        launch.get("round") and launch.get("shard") and location == prefix
        and re.fullmatch(r"[A-Za-z0-9_.-]+", launch.get("attempt", ""))
        and launch.get("engine") and launch.get("map")
    ):
        return launch
    return {}


SEQUENCE_SPAN = 2**32  # The launcher reserves this many sequences per recovery.


def launch_base(launch: dict[str, str]) -> int:
    base = launch.get("sequence_base", "")
    return int(base) if re.fullmatch(r"[1-9][0-9]{0,19}", base) else 0


class ScanLaunch:
    """Fence the default viewer's presentation and unversioned wrapper rail."""

    def __init__(self) -> None:
        self.fields: dict[str, str] = {}
        self.ready = False
        self.ssm_wrapper = True
        self.ready_before_manifest = False

    @property
    def recovery(self) -> bool:
        return launch_base(self.fields) > 1

    def sync(self, cache: ObjectCache) -> bool:
        """Return True when a new launch retires the presentation state."""
        self.ready = False
        if cache.inventory_error:
            return False
        if "_LAUNCH" not in cache.objects:
            self.ready = not self.fields
            self.ready_before_manifest |= self.ready
            return False
        fields = terminal_launch(cache.get("_LAUNCH"), cache.prefix)
        base, previous = launch_base(fields), launch_base(self.fields)
        if not fields or ("sequence_base" in fields and not base):
            return False
        if fields == self.fields:
            self.ready = True
            return False
        if self.fields and (
            fields["attempt"] == self.fields["attempt"]
            or (previous and base < previous + SEQUENCE_SPAN)
            or any(fields[key] != self.fields[key] for key in ("engine", "map"))
        ):
            return False
        retired = bool(self.fields) or self.ready_before_manifest
        self.fields, self.ready = fields, True
        self.ssm_wrapper = self.ssm_wrapper and not (retired or self.recovery)
        return retired

    def wrapper_snapshot(self, cache: ObjectCache, key: str, *, complete: bool = False) -> bytes | None:
        stamp = cache.objects.get(key)
        if stamp is None:
            return None
        # The shared keys carry no attempt. Recovery preflight requires the
        # previous instance to be terminal; only a PUT after _LAUNCH can own
        # a shared wrapper in that case. Equal timestamps are inconclusive.
        if self.recovery:
            launch_stamp = cache.objects.get("_LAUNCH")
            if not launch_stamp or not s3_written_after(stamp[2], launch_stamp[2]):
                return None
        return current_object(cache, key, complete=complete)


def s3_written_after(value: Any, boundary: Any) -> bool:
    if not isinstance(value, str) or not isinstance(boundary, str):
        return False
    try:
        after, before = (datetime.fromisoformat(stamp.replace("Z", "+00:00")) for stamp in (value, boundary))
        return after.tzinfo is not None and before.tzinfo is not None and after > before
    except ValueError:
        return False


def current_object(cache: ObjectCache, key: str, *, complete: bool = False) -> bytes | None:
    stamp = cache.objects.get(key)
    if stamp is None:
        return None
    if complete and cache.seen.get(key) != stamp:
        # A final wrapper is a separate object, never a ranged splice.
        cache.seen.pop(key, None)
        cache.data.pop(key, None)
    body = cache.get(key)
    return body if cache.seen.get(key) == stamp else None


def completed_wrapper(
    cache: ObjectCache, launch: ScanLaunch, stream: ViewerStream, shard: str,
) -> tuple[bytes | None, bool]:
    """Read the stored wrapper and indicate whether the producer requires it."""
    key = f"shard-{shard}.log"
    if stream.terminal_name == "_SPOT_INTERRUPTED" and stream.terminal_attempt:
        # Spot puts its marker first. The attempt-specific copy is best effort.
        key = f"attempt-{stream.terminal_attempt}-spot-interrupted/metricguard-shard-{shard}-active.log"
        return current_object(cache, key, complete=True), False
    body = stream.terminal_body
    if stream.terminal_name == report_corpus.MIXED_MARKER and (
        "publication" in body or launch.fields.get("report_set") == "1"
    ):
        publication = body.get("publication")
        if not isinstance(publication, dict) or (
            publication.get("schema_version") != "metricguard.shard_report_set.v1"
            or any(publication.get(field) != body.get(field)
                   for field in ("round", "shard", "attempt", "engine", "map", "repo_shas_sha256"))
        ):
            return None, True
        expected = publication.get("objects")
        digest = expected.get(key) if isinstance(expected, dict) else None
        payload = current_object(cache, key, complete=True)
        return (payload if payload is not None and hashlib.sha256(payload).hexdigest() == digest else None), True
    required = stream.terminal_name == "_DONE" and launch.fields.get("report_set") == "1"
    return launch.wrapper_snapshot(cache, key, complete=True), required


def bound_terminal_attempt(
    raw: bytes | None, prefix: str, message: str, version: tuple[str, int, int] | None,
) -> str:
    launch = terminal_launch(raw, prefix)
    marker = terminal_fields(message.split("\n", 1)[0])
    attempt, engine, shard_map = (launch.get(key, "") for key in ("attempt", "engine", "map"))
    base = launch_base(launch)
    if (
        launch
        and marker.get("attempt") == attempt
        and engine in (marker.get("requested_engine"), marker.get("engine"))
        and marker.get("map") == shard_map
        and ("shard" not in marker or marker["shard"] == launch.get("shard"))
        and (
            version is None
            or base > 0 and base <= version[2] < base + SEQUENCE_SPAN
        )
    ):
        return attempt
    return ""


def terminal_read_error(shard: str, marker: str, seconds: float) -> str:
    return (
        f"ERROR: {shard}: ended without a terminal S3 marker it could accept. "
        f"Listed {marker} could not be read or verified "
        f"for {seconds:g}s (status unavailable)."
    )


class ViewerStream:
    """One repository/attempt authority, independent of transport arrival order.

    Only a versioned successor retires the preceding observation. Legacy
    sidecars nominate provisional states without retiring an attempt.
    Until the successor's own log and frame arrive it is advancing, with no
    visible frame. LogDelta owns byte positions and retired rotation windows;
    its retirement set also governs pointers, frames and terminal refetches.
    """

    def __init__(self, *, preserve_sgr: bool = False) -> None:
        self.delta = LogDelta(preserve_sgr=preserve_sgr)
        self.key = ("", "")
        self.retired_repositories: set[str] = set()
        self.frame: dict[str, Any] = {}
        self.paired = False
        self.legacy = False
        self.latest_start: float | None = None
        self.version: tuple[str, int, int] | None = None
        self.ambiguous = False
        self.accepted_key = ("", "")
        self.legacy_signals: set[str] = set()
        self.conflicting_sequence: int | None = None
        self.terminal_body: dict[str, Any] = {}
        self.terminal_version: tuple[str, int, int] | None = None
        self.terminal_name = ""
        self.terminal_attempt = ""
        self.stamped_prefix: tuple[str, int] | None = None
        self._coverage_status = "unknown"
        self._pending_terminal: tuple[str, Any] | None = None
        self._pending_since = 0.0
        self._pending_launch = ("", 0)
        self.sequence_base = 0
        self.require_identity = False
        # Versioned attempts whose log bytes this session accepted, by identity.
        self.displayed_versions: dict[str, tuple[str, int, int]] = {}

    def owns(self, value: dict[str, Any]) -> bool:
        version = artifact_attempt(value)
        if version is None:
            return not self.require_identity and "attempt_identity" not in value
        return not self.sequence_base or self.sequence_base <= version[2] < self.sequence_base + SEQUENCE_SPAN

    @property
    def coverage_status(self) -> str:
        """A later receipt cannot repair a gap in the already emitted session."""
        if self.delta.coverage_lost or (
            self._coverage_status in ("complete", "prefix") and self.delta.transcript_replaced
        ):
            return "unavailable"
        # Without a receipt, a legacy rotation still has unknown coverage.
        return self._coverage_status

    @coverage_status.setter
    def coverage_status(self, status: str) -> None:
        self._coverage_status = status

    @property
    def terminal_log_complete(self) -> bool:
        """The current receipt owns terminal UI even after an earlier gap."""
        return self._coverage_status == "complete"

    @property
    def phase(self) -> str:
        return (
            "current"
            if self.frame and (self.paired or self.legacy) and not self.ambiguous
            else "advancing"
        )

    @property
    def shown_frame(self) -> dict[str, Any]:
        return self.frame if self.phase == "current" else {}

    def retired(self, key: tuple[str, str]) -> bool:
        if not key[1] and key[0] == self.key[0]:
            return False  # An unversioned UI/heartbeat may describe this retry.
        try:
            older = (
                self.latest_start is not None and bool(key[1]) and float(key[1]) < self.latest_start
            )
        except ValueError:
            older = False
        return (
            older
            or attempt_identity(key) in self.delta.retired_identities
            or (not key[1] and key[0] != self.key[0] and key[0] in self.retired_repositories)
        )

    def advance(
        self, key: tuple[str, str], *, next_attempt: bool = False, bound: bool = False
    ) -> bool:
        if not key[0] or self.retired(key):
            return False
        if key == self.key and not next_attempt:
            return True
        if key[0] == self.key[0] and not key[1] and not next_attempt:
            return True  # A heartbeat without an attempt cannot weaken a pointer.
        refining = key[0] == self.key[0] and not self.key[1] and not next_attempt
        if not refining:
            self.frame = {}
        self.key, self.paired, self.legacy = key, False, False
        if key[1] and bound:
            try:
                start = float(key[1])
                self.latest_start = (
                    max(start, self.latest_start) if self.latest_start is not None else start
                )
            except ValueError:
                pass  # Non-numeric legacy attempt tokens still use exact retirement.
        if self.frame and not self.frame_matches(self.frame):
            self.frame = {}
        return True

    def metadata(self) -> dict[str, Any]:
        repo, attempt = self.key
        return {"repo": repo, **({"started_at": attempt} if attempt else {})}

    def frame_matches(self, state: dict[str, Any]) -> bool:
        if self.version is not None:
            return artifact_attempt(state) == self.version
        if "attempt_identity" in state:
            return False
        if not current_dashboard(state, self.metadata()):
            return False
        # An unversioned first frame is supported for legacy rounds. Once a
        # prior attempt of this repository is known, its name alone cannot
        # bind an old UI snapshot to the retry's newly accepted log.
        return (
            bool(state.get("started_at"))
            or not self.key[1]
            or self.key[0] not in self.retired_repositories
        )

    def match(self, value: dict[str, Any], *, advance: bool = False) -> bool:
        """Only a complete, strictly ordered producer identity can retire a version."""
        version = artifact_attempt(value)
        if version is None or not self.owns(value):
            return False
        if version[2] == self.conflicting_sequence:
            return False
        if self.version == version:
            return True
        if self.version is not None and version[2] <= self.version[2]:
            return False
        if not advance:
            return False
        key = attempt_key(value)
        # No timestamp conversion or sidecar precedence participates here.
        if self.key[0]:
            self.delta.retired_identities.add(attempt_identity(self.key))
            self.retired_repositories.add(self.key[0])
        self.version, self.key = version, key
        self.frame, self.paired, self.legacy = {}, False, False
        self.ambiguous = False
        return True

    def observe(
        self,
        meta: dict[str, Any],
        heartbeat: dict[str, Any],
        state: dict[str, Any],
        fallback_repo: str = "",
        pointer: dict[str, Any] | None = None,
        stored_state: dict[str, Any] | None = None,
    ) -> None:
        values = [meta, heartbeat, state, pointer or {}]
        if stored_state is not None:
            values.append(stored_state)
        versions = [value for value in values if artifact_attempt(value) is not None and self.owns(value)]
        if self.version is not None or versions or self.require_identity or any(
            "attempt_identity" in value for value in values
        ):
            # Select by the producer's per-shard sequence, independent of the
            # transport and read order. Equal-sequence conflicting IDs retry.
            newest = max(versions, key=lambda v: artifact_attempt(v)[2]) if versions else {}
            identity = artifact_attempt(newest)
            conflict = identity is not None and any(
                artifact_attempt(v)[2] == identity[2] and artifact_attempt(v) != identity
                for v in versions
            )
            self.conflicting_sequence = identity[2] if conflict and identity is not None else None
            if not conflict:
                self.match(newest, advance=True)
            self.ambiguous = conflict
            if not conflict and stored_state is not None:
                frames = (state, stored_state, self.frame)
                self.frame = max(
                    (frame for frame in frames if self.frame_matches(frame)),
                    key=snapshot_time,
                    default={},
                )
            elif self.frame_matches(state):
                self.frame = state
            return

        if stored_state is not None and not state:
            state = stored_state

        # Compatibility for in-flight producers. Unbound observations may
        # withhold a frame and nominate a pending repository, but cannot add
        # an attempt to the retired set or advance its ordering watermark.
        self.ambiguous = False
        pointer_key = attempt_key(meta) if "attempt_identity" not in meta else ("", "")
        retired_snapshot = self.retired(pointer_key)
        self.advance(pointer_key)
        if not retired_snapshot or heartbeat.get("repo") != pointer_key[0]:
            self.advance(attempt_key(heartbeat))
        target = str(state.get("target") or "") if "attempt_identity" not in state else ""
        if (
            target
            and (not retired_snapshot or target != pointer_key[0])
            and self.advance((target, ""))
        ):
            old_start, new_start = self.frame.get("started_at"), state.get("started_at")
            if old_start and new_start and old_start != new_start:
                try:
                    newer = datetime.fromisoformat(
                        new_start.replace("Z", "+00:00")
                    ) > datetime.fromisoformat(old_start.replace("Z", "+00:00"))
                except (ValueError, TypeError, AttributeError):
                    newer = False
                if newer:
                    self.advance((target, ""), next_attempt=True)
            if self.frame_matches(state):
                self.frame = state
        signals = {str(v) for v in (pointer_key[0], heartbeat.get("repo"), target) if v}
        # Previously established stale observations do not make a current
        # pair ambiguous; a late join with unseen conflicting signals does.
        self.legacy_signals = signals
        signals = signals - (self.retired_repositories - {self.key[0]})
        self.ambiguous = len(signals) > 1
        if not self.key[0] and fallback_repo != "unknown":
            self.advance((fallback_repo, ""))
        self.legacy = not self.delta.identity and not meta.get("repo")

    def accept_log(self, meta: dict[str, Any]) -> bool:
        if not self.owns(meta):
            return False
        if self.version is not None or "attempt_identity" in meta:
            version = artifact_attempt(meta)
            if (
                version is not None and self.version is not None
                and version[2] < self.version[2]
                and self.delta.identity == attempt_identity(attempt_key(meta))
            ):
                # A successor signal withholds the old frame immediately, but
                # does not consume the unread suffix of its still-open byte rail.
                return True
            if not self.match(meta, advance=True):
                return False
            self.paired = True
            return True
        key = attempt_key(meta)
        # A heartbeat-first pending successor withholds the already accepted
        # predecessor. This is provisional, so a late join can still recover.
        if self.key[0] != key[0] and self.delta.identity == attempt_identity(key):
            return False
        if not self.advance(key, bound=True):
            return False
        if self.accepted_key[0] and key != self.accepted_key:
            self.retired_repositories.add(self.accepted_key[0])
        self.accepted_key = key
        self.ambiguous = len(self.legacy_signals - (self.retired_repositories - {key[0]})) > 1
        try:
            start = float(key[1])
            self.latest_start = (
                max(start, self.latest_start) if self.latest_start is not None else start
            )
        except ValueError:
            pass  # Legacy opaque attempt tokens have no numeric ordering.
        if self.frame and not self.frame_matches(self.frame):
            self.frame = {}
        self.paired = True
        return True

    def accepts_refetch(self, meta: dict[str, Any]) -> bool:
        if not self.owns(meta):
            return False
        if self.version is not None or "attempt_identity" in meta:
            version = artifact_attempt(meta)
            return version is not None and (
                self.version is None or version == self.version or version[2] > self.version[2]
            )
        key = attempt_key(meta)
        return bool(key[0]) and not self.retired(key)

    def own_offset(self, meta: dict[str, Any]) -> int | None:
        if attempt_key(meta) != self.key or self.retired(attempt_key(meta)):
            return None
        if self.version is not None and artifact_attempt(meta) != self.version:
            return None
        return valid_offset(meta)

    def terminal(
        self,
        cache: ObjectCache,
        *,
        inventory: dict[str, Any] | None = None,
        bodies: dict[str, bytes | None] | None = None,
    ) -> tuple[str, int] | None:
        objects = cache.objects if inventory is None else inventory
        present = [(name, code) for name, code in MARKERS if name in objects]
        if len(present) != 1:
            return None
        name, code = present[0]
        def read(key: str) -> bytes | None:
            if key not in objects or cache.objects.get(key) != objects[key]:
                return None
            payload = bodies.get(key) if key == name and bodies is not None else cache.get(key)
            if name == report_corpus.MIXED_MARKER and isinstance(cache, ObjectCache) and (
                cache.seen.get(key) != objects[key]
            ):
                return None
            return payload

        raw = read(name)
        if raw is None:
            return None
        prefix = getattr(cache, "prefix", "")
        launch_attempt = ""
        try:
            if name == report_corpus.MIXED_MARKER:
                location = prefix.rstrip("/").split("/")
                if len(location) != 2 or not location[1].startswith("shard-"):
                    return None
                mixed = report_corpus.bind_mixed_terminal(
                    [name], read, round_name=location[0], shard_name=location[1].removeprefix("shard-"),
                )
                body = mixed["marker"]
                launch_attempt = body["attempt"]
            else:
                message = shard_marker_message(raw.decode())
                if not message.strip():
                    return None
                body = mapping(raw)
                if "_LAUNCH" in objects:
                    launch_attempt = bound_terminal_attempt(
                        read("_LAUNCH"), prefix, message, artifact_attempt(body),
                    )
                    if not launch_attempt:
                        return None
        except ValueError:
            return None
        version = artifact_attempt(body)
        if "attempt_identity" in body and (
            version is None or not self.owns(body) or version[2] == self.conflicting_sequence
        ):
            return None
        if "attempt_identity" in body or self.version is not None:
            matched = self.match(body, advance=True)
            # Repo ordering controls the live frame and byte stream. The
            # launcher controls the outcome even after that repo has rotated.
            if not matched and not launch_attempt:
                return None
        self.terminal_body = body
        self.terminal_version = artifact_attempt(body)
        self.terminal_name = name
        self.terminal_attempt = launch_attempt
        return name, code

    def terminal_description(self, marker: str) -> str:
        if marker != report_corpus.MIXED_MARKER:
            return marker
        body = self.terminal_body
        counts = " ".join(f"{key}={value}" for key, value in body["counts"].items())
        outcomes = " ".join(f"{row['name']}={row['outcome']}" for row in body["repos"])
        return f"{marker} {counts} repositories [{outcomes}]"

    def expired_terminal_read(self, cache: ObjectCache, seconds: float) -> str:
        """Time a refused terminal revision independently of live log activity."""
        present = [name for name, _ in MARKERS if name in cache.objects]
        if not present:
            return ""
        name = " and ".join(present)
        revision = (name, tuple(cache.objects[key] for key in present))
        launch = terminal_launch(cache.get("_LAUNCH"), getattr(cache, "prefix", ""))
        previous_attempt, previous_base = self._pending_launch
        attempt, base = launch.get("attempt", ""), launch.get("sequence_base", "")
        sequence_base = launch_base(launch)
        new_launch = (
            bool(attempt) and attempt != previous_attempt
            and (not base or sequence_base > 0)
            and (not previous_base or sequence_base > previous_base)
        )
        if new_launch:
            self._pending_launch = (attempt, sequence_base)
        now = time.monotonic()
        # A listed launch whose read failed, a rewrite of that same launch,
        # and a newer repository within it cannot renew the terminal grace.
        if revision != self._pending_terminal or (new_launch and previous_attempt):
            self._pending_terminal = revision
            self._pending_since = now
        return name if now - self._pending_since >= seconds else ""

    def terminal_exit(self, code: int, *, scan_mode: bool = False, shard: str = "") -> int:
        if self.stamped_prefix is not None:
            repo, count = self.stamped_prefix
            print(f"Interrupted log prefix verified for {repo} through {count} bytes.", file=sys.stderr)
        if self.coverage_status == "unavailable":
            prefix = f"ERROR: {shard}: " if shard else ""
            print(f"{prefix}Terminal log coverage unavailable: session gap or unreconciled final receipt.",
                  file=sys.stderr)
            # Existing readers use 2 for an unreconciled transcript, with the
            # mixed-outcome exception. Scan presents outcome and coverage separately.
            if code == 0 or (not scan_mode and code != 5):
                return 2
        if self.coverage_status == "unknown":
            print("Terminal log coverage unknown: legacy producer has no final receipt.", file=sys.stderr)
        return code


def terminal_log_pair(
    cache: ObjectCache,
    data: bytes | None,
    meta: dict[str, Any],
    stream: ViewerStream | None = None,
) -> tuple[bytes | None, dict[str, Any]]:
    """Two bounded S3 refetches, then let the stream drain unattributed bytes.

    Keep the terminal bytes already available if a refetch fails or returns a
    shorter stale object. A coherent retry of those bytes can restore their
    attribution. Each refetch uses the existing bounded S3 command deadlines.
    """
    if stream is not None:
        # A retry may refresh the launch inventory and refuse the preceding
        # terminal. Start a separate receipt check for each admitted marker.
        stream.stamped_prefix = None
        stream.coverage_status = "unknown"
    receipt = stream.terminal_body.get("final_log") if stream is not None else None
    if isinstance(receipt, dict):
        return receipt_log_pair(cache, data, meta, stream, receipt)
    if stream is not None and stream.terminal_body.get("schema_version") == "metricguard.shard_terminal.v1":
        stream.coverage_status = "unavailable"
        return None, {"coverage_unavailable": True}
    coherent = coherent_log(data, meta)
    obsolete = coherent and stream is not None and not stream.accepts_refetch(meta)
    retry = getattr(cache, "retry_log_pair", None)
    retry_arguments: tuple[Any, ...] = ()
    bound_retry = getattr(cache, "retry_bound_log_pair", None)
    if stream is not None and stream.version is not None and bound_retry is not None:
        retry, retry_arguments = bound_retry, (stream.version,)
    if retry is not None:
        for _ in range(2):
            candidate, candidate_meta = retry(*retry_arguments)
            # Length alone says nothing about identity or coverage. A retry
            # may replace readable bytes only if it represents all of them in
            # the same attempt and at compatible absolute byte positions.
            allowed = coherent_log(candidate, candidate_meta) and (
                stream is None or stream.accepts_refetch(candidate_meta)
            )
            available_key = attempt_key(meta)
            available_offset = valid_offset(meta) or 0
            if stream is not None and (
                not available_key[0] or stream.retired(available_key) or available_key != stream.key
            ):
                available_key = stream.key
                available_offset = 0  # A retired attempt's position cannot label these bytes.
                if data is not None and stream.delta.identity == attempt_identity(stream.key):
                    _, observed_offset = stream.delta.terminal_offset(data, stream.own_offset(meta))
                    available_offset = (
                        observed_offset if observed_offset is not None else available_offset
                    )
            candidate_key = attempt_key(candidate_meta)
            compatible = bool(available_key[0]) and (
                candidate_key == available_key
                or (
                    stream is not None
                    and not available_key[1]
                    and candidate_key[0] == available_key[0]
                )
            )
            # Without stream history an unchanged sidecar cannot establish
            # which payload is stale. Preserve the initially readable bytes;
            # only a fresh, compatible pair can reconcile their attribution.
            if stream is None and candidate_meta.get("sha256") == meta.get("sha256"):
                compatible = False
            start = available_offset - (valid_offset(candidate_meta) or 0)
            covered = (
                data is not None
                and candidate is not None
                and (
                    (start >= 0 and candidate[start : start + len(data)] == data)
                    or (meta.get("unbound_position") is True and candidate == data)
                )
            )
            if allowed and (data is None or obsolete or (compatible and covered)):
                data, meta = candidate, candidate_meta
            if coherent_log(data, meta) and (stream is None or stream.accepts_refetch(meta)):
                break
    return data, meta


def receipt_log_pair(
    cache: ObjectCache,
    data: bytes | None,
    meta: dict[str, Any],
    stream: ViewerStream,
    receipt: dict[str, Any],
) -> tuple[bytes | None, dict[str, Any]]:
    """Verify the terminal byte boundary, falling back to the canonical log.

    A coherent live window proves identity, not final coverage. Only the full
    digest in the producer receipt authorizes completion or position zero.
    """
    stream.coverage_status = "unavailable"
    version = stream.terminal_version or stream.version
    if (
        receipt.get("status") == "not_started"
        and stream.terminal_name != "_DONE" and version and version[0] == "__bootstrap__"
    ):
        stream.coverage_status = "complete"
        return None, {}
    count, digest, key = (receipt.get(k) for k in ("total_bytes", "sha256", "canonical_log"))
    if not (
        receipt.get("status") == "available"
        and type(count) is int and count >= 0
        and isinstance(digest, str) and re.fullmatch(r"[0-9a-f]{64}", digest)
        and isinstance(key, str) and PurePosixPath(key).name == key and key.endswith(".scan_log")
        and version is not None
        and (not stream.terminal_attempt or receipt.get("shard_attempt") == stream.terminal_attempt)
        and (not stream.terminal_attempt or key == report_corpus.scan_artifact_names(version[0])[3])
    ):
        return None, {"coverage_unavailable": True}

    launch = receipt.get("shard_attempt", "")
    interrupted = stream.terminal_name == "_SPOT_INTERRUPTED" and bool(stream.terminal_attempt)
    spot_archive = f"attempt-{launch}-spot-interrupted/reports/{key}"
    candidates = [key]
    if stream.terminal_body.get("schema_version") == "metricguard.shard_terminal.v2":
        outcome = next(
            row["outcome"] for row in stream.terminal_body["repos"] if row["name"] == version[0]
        )
        candidates = [report_corpus.mixed_report_prefix({"marker": stream.terminal_body}, outcome) + key]
    elif isinstance(launch, str) and re.fullmatch(r"[A-Za-z0-9_.-]+", launch):
        candidates += [
            f"attempt-{launch}-{kind}/reports/{key}"
            for kind in ("failed", "spot-interrupted", "upload-failed", "in-progress")
        ]

    def verified(raw: bytes | None, *, allow_extension: bool = False) -> bytes | None:
        if raw is None or len(raw) < count or (len(raw) > count and not allow_extension):
            return None
        prefix = raw[:count]
        return prefix if hashlib.sha256(prefix).hexdigest() == digest else None

    def read_archive() -> bytes | None:
        for candidate in candidates:
            # A failed GET may have left an earlier coherent cache entry.
            if hasattr(cache, "seen"):
                cache.seen.pop(candidate, None)
                cache.data.pop(candidate, None)
            raw = cache.get(candidate)
            payload = verified(raw, allow_extension=interrupted and candidate == spot_archive)
            if payload is not None:
                return payload
        return None

    payload = None
    if valid_offset(meta) == 0 and coherent_log(data, meta) and artifact_attempt(meta) == version:
        payload = verified(data)
    if payload is None:
        payload = read_archive()
    if payload is None:
        retry = getattr(cache, "retry_bound_log_pair", None)
        if retry is not None:
            for _ in range(2):
                possible, owned = retry(version)
                if artifact_attempt(owned) == version and valid_offset(owned) == 0:
                    payload = verified(possible)
                # The final canonical publication may have become visible on
                # this inventory refresh even while its optional window failed.
                if payload is None:
                    payload = read_archive()
                if payload is not None:
                    break
    if payload is None:
        return None, {"coverage_unavailable": True}
    if interrupted:
        stream.stamped_prefix = (version[0], count)
    metadata = {
        "repo": version[0],
        "attempt_identity": dict(zip(("repo", "attempt", "sequence"), version, strict=True)),
        "offset": 0, "total_bytes": count, "sha256": digest, "final_receipt": True,
    }
    identity = attempt_identity(attempt_key(metadata))
    if stream.delta.identity == identity and any(
        start + length > count or hashlib.sha256(payload[start:start + length]).digest() != sha
        for start, length, sha in stream.delta.accepted_chunks
    ):
        return None, {"coverage_unavailable": True}
    if stream.delta.identity == identity and stream.delta.gapped:
        return None, {"coverage_unavailable": True}
    retired_terminal = stream.version != version and stream.delta.identity != identity
    if retired_terminal and stream.delta.identity:
        # The completed repo's verified archive must not be replayed over the
        # newer repo's scrollback. The verified stamp and the session gap are
        # reported independently.
        return None, {"coverage_unavailable": True}
    stream.coverage_status = "prefix" if interrupted else "complete"
    return payload, metadata | {"separate_terminal_log": retired_terminal}


REPORT_SET_SCHEMA = "metricguard.shard_report_set.v1"
_SHA256 = re.compile(r"[0-9a-f]{64}")


def committed_report_set(
    stream: ViewerStream, launch: dict[str, str], prefix: str,
) -> tuple[bool, dict[str, str] | None]:
    """Return whether the terminal commits every scan log, and their digests.

    A completed or mixed shard of a report-set launch publishes one manifest
    of every canonical artifact. It counts only for the launch attempt that
    the terminal marker itself bound, and only through its typed fields.
    """
    body = stream.terminal_body
    if stream.terminal_name not in ("_DONE", report_corpus.MIXED_MARKER) or not (
        "publication" in body or launch.get("report_set") == "1"
    ):
        return False, None
    publication = body.get("publication")
    location = prefix.rstrip("/").split("/")
    if not (
        isinstance(publication, dict) and stream.terminal_attempt
        and len(location) == 2 and location[1].startswith("shard-")
    ):
        return True, None
    expected = {
        "schema_version": REPORT_SET_SCHEMA, "round": location[0],
        "shard": location[1].removeprefix("shard-"), "attempt": stream.terminal_attempt,
        "engine": launch.get("engine"), "map": launch.get("map"),
    }
    if stream.terminal_name == report_corpus.MIXED_MARKER:
        same_set = all(
            publication.get(key) == body.get(key)
            for key in ("round", "shard", "attempt", "engine", "map", "repo_shas_sha256")
        )
    else:
        message = body.get("message")
        committed = re.findall(
            r"(?:^|\s)repo_shas_sha256=(\S+)", message if isinstance(message, str) else "",
        )
        same_set = committed == [publication.get("repo_shas_sha256")]
    objects = publication.get("objects")
    if not (
        same_set and all(publication.get(key) == value for key, value in expected.items())
        and isinstance(objects, dict)
        and all(isinstance(key, str) and isinstance(value, str) and _SHA256.fullmatch(value)
                for key, value in objects.items())
    ):
        return True, None
    return True, objects


def committed_log_key(stream: ViewerStream, repo: str) -> str | None:
    canonical = str(report_corpus.scan_artifact_names(repo)[3])
    if stream.terminal_name != report_corpus.MIXED_MARKER:
        return canonical
    rows = stream.terminal_body.get("repos")
    outcomes = [
        row.get("outcome") for row in (rows if isinstance(rows, list) else [])
        if isinstance(row, dict) and row.get("name") == repo
    ]
    # Only a published repository has a committed log in the mixed manifest.
    if outcomes != ["published"]:
        return None
    return str(report_corpus.mixed_report_prefix({"marker": stream.terminal_body}, "published")) + canonical


def committed_history_suffix(
    cache: ObjectCache, record: tuple[int, str, bool] | None, key: str | None, digest: str | None,
) -> tuple[bytes | None, str]:
    """The committed bytes after the displayed prefix, or why there are none."""
    if key is None or digest is None:
        return None, "the committed report set has no scan log for it"
    if record is None or not record[2]:
        return None, "its displayed log has a gap or rotation"
    displayed, shown_digest, _ = record
    if shown_digest == digest:
        return b"", ""  # Every committed byte is already on screen.
    payload = current_object(cache, key, complete=True)
    if hasattr(cache, "data"):
        # One bounded read; the archive stays in S3, not in viewer memory.
        cache.data.pop(key, None)
        cache.seen.pop(key, None)
    if payload is None or hashlib.sha256(payload).hexdigest() != digest:
        return None, "its committed scan log could not be read or verified"
    if len(payload) < displayed or hashlib.sha256(payload[:displayed]).hexdigest() != shown_digest:
        return None, "the displayed bytes are not a prefix of its committed scan log"
    return payload[displayed:], ""


def settle_earlier_histories(
    cache: ObjectCache, scan: ScanLines, shard: str,
) -> list[tuple[str, bytes]]:
    """Reconcile each earlier displayed scan with its committed same-attempt log.

    Return the undisplayed bytes of each earlier repository, oldest first.
    A repository whose displayed bytes are not an exact prefix of its
    committed log, or whose committed log cannot be read and verified, is
    reported by name, and the session's coverage becomes unavailable.
    """
    stream, delta = scan.stream, scan.delta
    final = stream.terminal_version
    if final is None:
        return []
    earlier = sorted(
        ((identity, version) for identity, version in stream.displayed_versions.items()
         if version[2] < final[2]),
        key=lambda item: item[1][2],
    )
    if not earlier:
        return []
    prefix = getattr(cache, "prefix", "")
    required, objects = committed_report_set(stream, terminal_launch(cache.get("_LAUNCH"), prefix), prefix)
    recovered = []
    for identity, (repo, _, _) in earlier:
        if not required:
            print(
                f"Completed scan history for {repo} not verified: "
                "the terminal marker commits no scan log for it.",
                file=sys.stderr, flush=True,
            )
            continue
        if objects is None:
            suffix, reason = None, "the terminal marker has no committed report set for this launch"
        else:
            key = committed_log_key(stream, repo)
            suffix, reason = committed_history_suffix(
                cache, delta.history(identity), key, objects.get(key) if key is not None else None,
            )
        if suffix is None:
            delta.coverage_lost = True
            print(
                f"ERROR: {shard}: Completed scan history for {repo} unavailable: {reason}.",
                file=sys.stderr, flush=True,
            )
        elif suffix:
            recovered.append((repo, suffix))
    return recovered


class ScanLines:
    """Validate paired uploads; preserve pending lines before a repo separator."""

    def __init__(
        self, mode: str = "all", *, prefix: bool = False, separators: bool = True,
        preserve_sgr: bool = False, collect_progress: bool = False,
    ) -> None:
        self.stream = ViewerStream(preserve_sgr=preserve_sgr)
        self.delta = self.stream.delta
        self.filter = mode
        self.prefix = prefix
        self.repo = ""
        self.separators = separators
        self.collect_progress = collect_progress
        self.live_records: list[str] = []

    def reset_launch(self) -> None:
        self.stream = ViewerStream(preserve_sgr=self.delta.preserve_sgr)
        self.delta = self.stream.delta
        self.repo = ""
        self.live_records.clear()

    def terminal_worker_records(
        self, live: bytes | None, meta: dict[str, Any],
        final: bytes | None, final_meta: dict[str, Any],
    ) -> list[str]:
        """Take newly earned work only from the same-poll, verified live bytes."""
        offset = valid_offset(meta)
        if not (
            self.collect_progress and live is not None and final is not None
            and offset is not None and offset <= self.delta.end
            and self.delta.identity == attempt_identity(attempt_key(meta))
            and artifact_attempt(meta) == artifact_attempt(final_meta)
            and coherent_log(live, meta) and final[offset : offset + len(live)] == live
        ):
            return []
        pending = self.delta.pending + live[self.delta.end - offset :]
        return [
            line for line in clean(pending[:pending.rfind(b"\n") + 1].decode(errors="replace")).splitlines()
            if line.startswith("SCAN_PROGRESS ")
        ]

    def feed_ordered(
        self, cache: ObjectCache, data: bytes | None, meta: dict[str, Any],
        *, direct: dict[str, bytes] | None = None, final: bool = False,
    ) -> str:
        self.live_records.clear()
        text = ""
        version, offset = artifact_attempt(meta), valid_offset(meta)
        if version is not None and offset is not None and self.stream.owns(meta) and coherent_log(data, meta):
            cursor = self.delta.end if self.delta.identity == attempt_identity(attempt_key(meta)) else 0
            limit = 8 * 1024 * 1024
            for start in range(cursor // limit * limit, offset, limit):
                key = history_log_key(version, start)
                window = mapping(direct[key] if direct is not None and key in direct else cache.get(key))
                owned, encoded = window.get("metadata"), window.get("data_base64")
                if not (
                    window.get("schema_version") == "metricguard.log_window.v1"
                    and isinstance(owned, dict) and artifact_attempt(owned) == version
                    and owned.get("log_key") == key and valid_offset(owned) == start
                    and isinstance(encoded, str)
                ):
                    break
                try:
                    chunk = base64.b64decode(encoded, validate=True)
                except ValueError:
                    break  # Retry a torn history object before consuming its suffix.
                if len(chunk) != limit or not coherent_log(chunk, owned):
                    break
                text += self.feed(chunk, owned)
                # History remains durable remotely; retain only its watermark here.
                if hasattr(cache, "data"):
                    cache.data.pop(key, None)
                    cache.seen.pop(key, None)
        return text + self.feed(data, meta, final=final)

    def format(self, text: str) -> str:
        text = filter_lines(text, self.filter)
        return (
            "".join(f"[{self.repo}] {line}" for line in text.splitlines(keepends=True))
            if self.prefix
            else text
        )

    def finish(self) -> str:
        return self.format(self.delta.finish_gaps())

    def history_block(self, repo: str, data: bytes) -> str:
        """Undisplayed bytes of an earlier scan, after a separator naming it."""
        delta = LogDelta(preserve_sgr=self.delta.preserve_sgr)
        text = delta.feed(data, f"history:{repo}", final=True)
        if text and not text.endswith("\n"):
            text += "\n"
        current, self.repo = self.repo, repo
        try:
            return f"--- repository: {repo} (rest of its completed scan log) ---\n" + self.format(text)
        finally:
            self.repo = current

    def feed(self, data: bytes | None, meta: dict[str, Any], *, final: bool = False) -> str:
        if not coherent_log(data, meta):
            if not final or data is None:
                if final and meta.get("coverage_unavailable"):
                    self.stream.coverage_status = "unavailable"
                    return self.format(self.delta.finish_gaps())
                return self.finish() if final else ""
            identity = (
                attempt_identity(self.stream.key)
                if self.stream.key[0]
                else self.delta.identity or "terminal:unknown"
            )
            text = ""
            drain_delta = self.delta
            if self.stream.version is not None and meta.get("unbound_position") is True:
                # Without a published position, equal bytes do not prove an
                # old window. Preserve every available byte under unknown position.
                text, offset = self.finish(), None
                # Compatibility-only producers have no terminal receipt. An
                # extending observed byte window can share its overlap, while
                # equal/disjoint windows remain explicitly unpositioned. This
                # never establishes terminal coverage for the v1 receipt rail.
                if self.delta.previous and len(data) > len(self.delta.previous) and data.startswith(self.delta.previous):
                    _, offset = self.delta.terminal_offset(data, None)
                if offset is None:
                    drain_delta = LogDelta(preserve_sgr=self.delta.preserve_sgr)
                    identity = "terminal:unpositioned"
            elif identity == self.delta.identity:
                retired, offset = self.delta.terminal_offset(data, self.stream.own_offset(meta))
                if retired:
                    return self.finish()
            else:
                # A successor may terminate before its first paired upload.
                # Its bytes cannot consume the predecessor's offsets, even
                # when both attempts contain the very same prefix/lines.
                text, offset = self.finish(), None
            # Final best-effort uploads may permanently outlive their sidecar.
            # Preserve the observed-byte overlap, but make no repository claim
            # for these unverified bytes (including any pending partial line).
            self.repo = "unknown"
            print(
                "Terminal log metadata unavailable or inconsistent after bounded retries; "
                "draining available bytes with unknown repository/attempt attribution.",
                file=sys.stderr,
            )
            addition = drain_delta.feed(data, identity, offset, final=True)
            if addition and not addition.endswith("\n"):
                addition += "\n"
            return text + self.format(addition)
        assert data is not None
        repo = str(meta["repo"])
        identity = attempt_identity(attempt_key(meta))
        if final and meta.get("separate_terminal_log") and not self.delta.identity:
            # A late join already saw the successor's metadata, without
            # displaying its log. Drain the authenticated older receipt in
            # isolation and leave the current repository watermark intact.
            delta = LogDelta(preserve_sgr=self.delta.preserve_sgr)
            self.repo = repo
            return self.format(delta.feed(data, identity, 0, final=True))
        if not self.stream.accept_log(meta):
            if final and meta.get("final_receipt"):
                self.stream.coverage_status = "unavailable"
            return self.finish() if final else ""
        if (version := artifact_attempt(meta)) is not None:
            self.stream.displayed_versions.setdefault(identity, version)
        text = ""
        if identity != self.delta.identity:
            text = self.finish()
            if self.separators and self.repo and repo != self.repo:
                text += f"--- repository: {repo} ---\n"
            self.repo = repo
        if meta.get("final_receipt"):
            # The authenticated payload supplies every byte through its
            # boundary. Deferred live bytes may extend beyond that stamp.
            self.delta.deferred.clear()
        rotations = len(self.delta.retired_windows) if self.delta.identity == identity else 0
        addition = self.delta.feed(data, identity, valid_offset(meta), final=final)
        if (
            self.collect_progress and not final and self.stream.key == attempt_key(meta)
            and not self.stream.ambiguous and rotations == len(self.delta.retired_windows)
        ):
            bound = artifact_attempt(meta) is not None
            for line in addition.splitlines():
                plain = clean(line)
                if plain.startswith("SCAN_EXIT_RESULT ") or (
                    bound and plain.startswith(("SCAN_PROGRESS ", "SCAN_PHASE_PROGRESS "))
                ):
                    self.live_records.append(plain)
        if final and addition and not addition.endswith("\n") and not meta.get("final_receipt"):
            addition += "\n"
        if meta.get("final_receipt") and (
            self.delta.gapped or self.delta.end != meta["total_bytes"]
            or self.delta.transcript_digest.hexdigest() != meta["sha256"]
        ):
            self.stream.coverage_status = "unavailable"
        return text + self.format(addition)


def live_scan_frame(state: dict[str, Any]) -> dict[str, Any]:
    """Select the one current progress surface from a supported snapshot."""
    if (
        state.get("schema_version") != "metricguard.ui_state.v1"
        or state.get("state") in ("finished", "failed")
    ):
        return {}
    phase = state.get("phase")
    if isinstance(phase, dict) and phase.get("active") is True:
        if all(isinstance(phase.get(key), str) for key in ("phase", "detail", "eta_text")):
            if type(phase.get("elapsed_seconds")) in (int, float):
                return {"phase": phase}
        return {}
    return worker_scan_frame(state.get("worker"))


def worker_scan_frame(worker: Any, *, completed: bool = False) -> dict[str, Any]:
    if isinstance(worker, dict) and (
        worker.get("terminal" if completed else "active") is True
    ):
        # The newer snapshot carries rendered weight as well as earned work.
        # A log counter or a legacy snapshot cannot supply the missing state.
        numbers = (
            "total", "done_tasks", "total_weight", "completed_weight", "displayed_weight",
            "displayed_percent", "elapsed_seconds", "max_severity_weight",
        )
        if (
            all(type(worker.get(key)) in (int, float) for key in numbers)
            and all(0 <= worker[key] < math.inf for key in numbers)
            and 0 <= worker["done_tasks"] <= worker["total"]
            and 0 <= worker["displayed_weight"] <= worker["completed_weight"] <= worker["total_weight"]
            and worker["displayed_percent"] <= 100
            and type(worker.get("terminal")) is bool
            and (not worker["terminal"] or (
                worker["done_tasks"] == worker["total"]
                and worker["completed_weight"] == worker["total_weight"]
            ))
            and isinstance(worker.get("eta_text"), str)
            and isinstance(worker.get("recent_files"), list)
            and "weighted_mode" in worker
        ):
            return {"worker": worker | {"active": True}} if completed else {"worker": worker}
    return {}


_QUOTED_FIELD = r"""(?:'[^'\\]*(?:\\.[^'\\]*)*'|"[^"\\]*(?:\\.[^"\\]*)*")"""
_PHASE_EVENT = re.compile(
    rf"SCAN_PHASE_PROGRESS timestamp=(\S+) phase=({_QUOTED_FIELD}) "
    rf"detail=({_QUOTED_FIELD}) eta=({_QUOTED_FIELD})"
)
_WORKER_EVENT = re.compile(
    rf"SCAN_PROGRESS timestamp=(\S+) completed=([0-9]{{1,18}})/([0-9]{{1,18}}) "
    rf"weighted_work=([0-9]{{1,18}})/([0-9]{{1,18}}) percent=([0-9]{{1,3}}) eta=({_QUOTED_FIELD})"
)


def phase_event(line: str) -> tuple[float, dict[str, Any]] | None:
    match = _PHASE_EVENT.fullmatch(line)
    if not match:
        return None
    stamp, *values = match.groups()
    at = snapshot_time({"updated_at": stamp})
    if not math.isfinite(at):
        return None
    try:
        name, detail, eta = (event_text(value) for value in values)
    except (ValueError, SyntaxError):
        return None
    return at, {"phase": name, "detail": detail, "eta_text": eta, "active": True}


def event_text(value: str) -> str:
    return TERMINAL_CONTROL.sub("", ast.literal_eval(value)).replace("\n", " ").replace("\t", " ")


def earned_worker_event(line: str, plan: dict[str, Any]) -> tuple[float, dict[str, Any]] | None:
    """A durable progress record reports earned work. The snapshot supplies the plan."""
    match = _WORKER_EVENT.fullmatch(line)
    if not match or not plan:
        return None
    stamp, tasks, total, weight, capacity, percent, eta = match.groups()
    at = snapshot_time({"updated_at": stamp})
    done, total_tasks, earned, total_weight, pct = map(int, (tasks, total, weight, capacity, percent))
    terminal = done == total_tasks and earned == total_weight
    earned_percent = min(99, 100 * earned // total_weight) if total_weight else 0
    if not (
        math.isfinite(at) and total_tasks == plan["total"] and total_weight == plan["total_weight"]
        and plan["done_tasks"] <= done <= total_tasks
        and plan["completed_weight"] <= earned <= total_weight
        and pct == (100 if terminal else earned_percent)
    ):
        return None
    try:
        eta_text = event_text(eta)
    except (ValueError, SyntaxError):
        return None
    # A progress line has no recent-file or severity changes of its own.
    return at, plan | {
        "done_tasks": done, "completed_weight": earned, "eta_text": eta_text,
        "displayed_weight": earned, "displayed_percent": pct, "terminal": terminal, "active": True,
    }


def operator_log(text: str, mode: str) -> str:
    if mode == "phases":
        # Explicit request to see the producer's phase diagnostics.
        return text
    return "".join(
        line for line in text.splitlines(keepends=True)
        if not MACHINE_RECORD.match(clean(line))
    )


class ScanTerminal:
    """The scan log owns scrollback. Only the shared CLI progress is live."""

    def __init__(self) -> None:
        from metricguard.ux.console import RichConsole

        self.renderer = RichConsole()
        self.console = self.renderer._console
        self.interactive = sys.stderr.isatty() and self.console.is_interactive
        self.shared_terminal = (
            self.interactive and sys.stdout.isatty()
            and os.ttyname(sys.stdout.fileno()) == os.ttyname(sys.stderr.fileno())
        )
        self.live: Any = None
        self.last_frame: dict[str, Any] = {}
        self.width = 0
        self.attempt = ("", "")
        self.last_worker: dict[str, Any] = {}
        self.worker_at = float("-inf")
        self.log_phase: tuple[float, dict[str, Any]] | None = None
        self.phase_at = float("-inf")
        self.scan_exited = False
        self.fallback_shown = False
        self.panel_lines: list[str] = []
        self.after_header: list[str] = []

    def close(self) -> None:
        if self.live is not None:
            self.live.stop()
            self.live = None
        self.last_frame = {}

    def retire_launch(self) -> None:
        self.close()
        self.panel_lines.clear()
        self.after_header.clear()
        self.attempt = ("", "")
        self.last_worker = {}
        self.log_phase = None
        self.worker_at = self.phase_at = float("-inf")
        self.scan_exited = False
        self.fallback_shown = False

    def write_wrapper(self, text: str) -> None:
        if text and self.live is not None and self.shared_terminal:
            self.write_terminal(text)
        else:
            sys.stdout.write(text)
            sys.stdout.flush()

    def write_terminal(self, text: str) -> None:
        from rich.text import Text

        if text:
            body = text.rstrip("\n")
            styled = Text.from_ansi(body, end="")
            styled.append(text[len(body):])
            self.console.print(styled, end="", soft_wrap=True)

    def write_scan_text(self, text: str, state: dict[str, Any], *, finished: bool) -> None:
        """Keep producer styling and reflow wide Rich panels as complete blocks."""
        from rich.cells import cell_len

        if self.after_header:
            # Log and UI state are separate reads. A header can be complete
            # one poll before its typed layout arrives. Retain its position.
            if not self.reflow_panel(state):
                self.write_terminal("".join(self.panel_lines))
            self.panel_lines.clear()
            text = "".join(self.after_header) + text
            self.after_header.clear()
        ready = []
        lines = text.splitlines(keepends=True)
        for index, line in enumerate(lines):
            plain = clean(line)
            if not self.panel_lines and plain.startswith("╭") and cell_len(plain.rstrip()) > self.console.width:
                self.panel_lines.append(line)
                continue
            if not self.panel_lines:
                ready.append(line)
                continue
            self.panel_lines.append(line)
            if plain.startswith("╰") or not plain.startswith("│") or len(self.panel_lines) >= 128:
                self.write_terminal("".join(ready))
                ready.clear()
                if plain.startswith("╰") and not state.get("header") and not finished and (
                    "Active Engines" in (top := clean(self.panel_lines[0])) and "File Discovery" in top
                ):
                    self.after_header = lines[index + 1:] or [""]
                    return
                if not plain.startswith("╰") or not self.reflow_panel(state):
                    self.write_terminal("".join(self.panel_lines))
                self.panel_lines.clear()
        if finished:
            ready.extend(self.panel_lines)
            self.panel_lines.clear()
        self.write_terminal("".join(ready))

    def reflow_panel(self, state: dict[str, Any]) -> bool:
        from rich.panel import Panel
        from rich.text import Text

        top = clean(self.panel_lines[0])
        if "Active Engines" in top and "File Discovery" in top and state.get("header"):
            header = {key: state[key] for key in ("header", "engine_layers", "banner_facts") if key in state}
            rendered = self.render_frame(header)
            for i, line in enumerate(lines := rendered.splitlines(keepends=True)):
                if clean(line).startswith("╭") and "Active Engines" in line:
                    # The producer's banner was already displayed.
                    self.write_terminal("".join(lines[i:]))
                    return True
        if len(self.panel_lines) > 2 and clean(self.panel_lines[1]).startswith("│  ◐ Finalizing results…"):
            self.renderer.print_finalizing()
            return True
        if "Policy Gate · BLOCKED" not in top:
            return False
        title = re.fullmatch(r"╭─+ (.+?) ─+╮\s*", top)
        if title is None:
            return False
        lines = [Text.from_ansi(line.rstrip("\n")) for line in self.panel_lines]
        if any(not line.plain.startswith("│  ") or not line.plain.endswith("  │") for line in lines[1:-1]):
            return False
        body = Text()
        previous = ""
        for line in lines[1:-1]:
            paragraph = line[3:-3]
            paragraph.rstrip()
            if len(body):
                body.append(" " if previous and paragraph.plain and not paragraph.plain.startswith(" ") else "\n")
            body.append_text(paragraph)
            previous = paragraph.plain
        border = lines[0].get_style_at_offset(self.console, 0)
        self.console.print(Panel(
            body, title=lines[0][title.start(1):title.end(1)],
            border_style=border, expand=False, padding=(0, 2),
        ))
        return True

    def render_frame(self, frame: dict[str, Any]) -> str:
        from rich.console import Console

        stream = io.StringIO()
        render_dashboard(frame, Console(
            file=stream, width=self.console.width, force_terminal=True,
            color_system=self.console.color_system,
        ))
        return stream.getvalue()

    def refresh_width(self) -> None:
        if self.live is not None and self.width != self.console.width:
            self.update_live(self.last_frame)

    def update_live(self, frame: dict[str, Any]) -> None:
        from rich.live import Live
        from rich.text import Text

        renderable = Text.from_ansi(self.render_frame(frame).removesuffix("\n"), end="")
        if self.live is None:
            self.live = Live(
                renderable, console=self.console, auto_refresh=False, transient=True,
                redirect_stdout=False, redirect_stderr=True,
            )
            self.live.start(refresh=True)
        else:
            self.live.update(renderable, refresh=True)
        self.last_frame, self.width = frame, self.console.width

    def show_worker(self, worker: dict[str, Any]) -> None:
        previous = self.last_worker
        if previous and worker["terminal"] and not previous["terminal"] and worker["weighted_mode"]:
            # The CLI lets terminal credit settle over a short redraw window.
            # Interpolate only the jump that the producer has already earned.
            start = previous["displayed_weight"]
            earned = worker["completed_weight"]
            for quarter in (1, 2, 3):
                weight = start + (earned - start) * quarter / 4
                if start < weight < earned:
                    self.update_live({"worker": worker | {"displayed_weight": weight}})
                    time.sleep(0.1)
            worker = worker | {"displayed_weight": earned, "displayed_percent": 100}
        if self.last_frame != {"worker": worker} or self.width != self.console.width:
            self.update_live({"worker": worker})
        self.last_worker = worker

    def progress_frame(
        self, state: dict[str, Any], records: list[str],
    ) -> tuple[dict[str, Any], dict[str, Any]]:
        frame = live_scan_frame(state)
        stamp = snapshot_time(state)
        worker_live = bool(frame.get("worker"))
        worker = frame.get("worker") or (
            worker_scan_frame(state.get("worker"), completed=True).get("worker")
            if self.last_worker and state.get("schema_version") == "metricguard.ui_state.v1" else {}
        )
        worker = worker or {}
        if worker and self.last_worker and (
            stamp < self.worker_at or worker["done_tasks"] < self.last_worker["done_tasks"]
            or worker["completed_weight"] < self.last_worker["completed_weight"]
            or worker["displayed_weight"] < self.last_worker["displayed_weight"]
        ):
            worker = self.last_worker
        fresh_phase = False
        phase_events = []
        for record in records:
            if record.startswith("SCAN_PHASE_PROGRESS "):
                event = phase_event(record)
                if event and (self.log_phase is None or event[0] > self.log_phase[0]):
                    self.log_phase = event
                    fresh_phase = True
                    phase_events.append(event)
            elif record.startswith("SCAN_PROGRESS "):
                event = earned_worker_event(record, worker or self.last_worker)
                if event and event[0] > max(stamp, self.worker_at):
                    self.worker_at, worker = event
        phase = frame.get("phase")
        phase_state = state.get("phase")
        if self.log_phase is not None and self.log_phase[0] >= self.phase_at:
            at, detail = self.log_phase
            # Phase finish publishes an inactive snapshot just after its last
            # event. Show that last detail in place on this observation only.
            matching_end = (
                fresh_phase and isinstance(phase_state, dict) and phase_state.get("active") is False
                and all(phase_state.get(k) == detail[k] for k in ("phase", "detail", "eta_text"))
            )
            if at >= self.worker_at and (matching_end or (at > stamp and (fresh_phase or phase))):
                phase = detail | {"elapsed_seconds": (phase or {}).get("elapsed_seconds", 0)}
                self.phase_at = at
        if phase and self.worker_at > max(stamp, self.phase_at):
            phase = None
        if phase and self.last_frame.get("phase", {}).get("phase") != phase["phase"]:
            # A poll may observe the first and latest detail of the same
            # phase together. Never replay phases older than the current one.
            for at, detail in phase_events[:-1]:
                if at >= self.worker_at and detail["phase"] == phase["phase"] and detail["detail"] != phase["detail"]:
                    self.update_live({"phase": detail | {"elapsed_seconds": 0}})
                    time.sleep(0.1)
                    break
        if worker:
            self.worker_at = max(self.worker_at, stamp)
        if phase:
            return {"phase": phase}, worker
        if worker and (worker_live or self.worker_at > stamp):
            return {"worker": worker}, worker
        return {}, worker

    def present(
        self, state: dict[str, Any], attempt: tuple[str, str], text: str, records: list[str],
        *, finished: bool,
    ) -> None:
        if not self.interactive:
            sys.stdout.write(text)
            sys.stdout.flush()
            return

        if self.attempt != attempt:
            self.close()
            self.write_scan_text("", {}, finished=True)
            self.last_worker = {}
            self.log_phase = None
            self.worker_at = self.phase_at = float("-inf")
            self.scan_exited = False
        self.attempt = attempt
        # The scan's log can finish before the snapshot or shard marker is
        # published. A lagging progress frame must then stay retired.
        self.scan_exited |= any(record.startswith("SCAN_EXIT_RESULT ") for record in records)
        if finished:
            # A poll can carry both earned completion and the terminal marker.
            # Settle an observed worker, without replaying archived progress.
            frame = {}
            worker = self.completed_worker(state, records)
        else:
            frame, worker = ({}, {}) if self.scan_exited else self.progress_frame(state, records)
        if "worker" not in frame and worker and worker["terminal"] and self.last_worker and worker != self.last_worker:
            self.show_worker(worker)
        if not frame:
            self.close()
        self.write_scan_text(text, state, finished=finished)
        if not frame:
            active = any(
                isinstance(state.get(key), dict) and state[key].get("active", True)
                for key in ("phase", "worker")
            )
            unavailable = state.get("schema_version") != "metricguard.ui_state.v1" or active
            stopped = finished or self.scan_exited or state.get("state") in ("finished", "failed")
            if unavailable and not stopped and not self.fallback_shown:
                print("Scan progress snapshot unavailable; showing shard logs.", file=sys.stderr)
                self.fallback_shown = True
            return
        self.fallback_shown = False
        if "worker" in frame:
            self.show_worker(worker)
        elif frame != self.last_frame or self.console.width != self.width:
            self.update_live(frame)

    def completed_worker(self, state: dict[str, Any], records: list[str]) -> dict[str, Any]:
        plan = self.last_worker
        if not plan or plan["terminal"] or self.scan_exited:
            return {}
        stamp = snapshot_time(state)
        worker = worker_scan_frame(state.get("worker"), completed=True).get("worker", {})
        if worker and stamp >= self.worker_at and all(
            worker[key] == plan[key] for key in ("total", "total_weight")
        ):
            return worker
        for record in reversed(records):
            event = earned_worker_event(record, plan)
            if event and event[0] > max(stamp, self.worker_at) and event[1]["terminal"]:
                return event[1]
        return {}


def slowest(data: bytes | None, repo: str) -> list[dict[str, Any]]:
    rows = []
    for line in (data or b"").splitlines():
        row = mapping(line)
        if row.get("repo") == repo:
            try:
                row["elapsed_ms"] = float(row.get("elapsed_ms", 0))
                rows.append(row)
            except (ValueError, TypeError):
                continue
    return sorted(rows, key=lambda row: row["elapsed_ms"], reverse=True)[:5]


def heartbeat_line(heartbeat: dict[str, Any]) -> str:
    age = heartbeat.get("last_progress_age_seconds", "unknown")
    try:
        flag = " NO PROGRESS >=10 min" if float(age) >= 600 else ""
    except (ValueError, TypeError):
        flag = ""
    return f"phase={heartbeat.get('phase', 'unknown')} last_progress_age_seconds={age} state={heartbeat.get('state', 'unknown')}{flag}"


class CensusHeader:
    def __init__(self) -> None:
        self.repo = ""
        self.signal = ""
        self.changed_at: float | None = None

    def lines(
        self,
        shard: str,
        heartbeat: dict[str, Any],
        status: dict[str, Any],
        log: str,
        census: bytes | None,
        repo: str,
        position: str,
        threshold: float,
    ) -> list[str]:
        now = time.time()
        if self.repo != repo:
            self.repo, self.signal, self.changed_at = repo, "", None
        signals = [line for line in log.splitlines() if PROGRESS.search(line)]
        signal = signals[-1] if signals else ""
        identity = progress_signature(signal)
        if signal and identity != self.signal:
            self.signal, self.changed_at = identity, now
            stamp = re.search(r"timestamp=(\S+)", signal)
            if stamp:
                try:
                    self.changed_at = min(
                        now, datetime.fromisoformat(stamp[1].replace("Z", "+00:00")).timestamp()
                    )
                except ValueError:
                    pass
        minutes = (now - self.changed_at) / 60 if self.changed_at is not None else None
        stalled = (
            f" NO PROGRESS {minutes:.1f} min"
            if minutes is not None and minutes >= threshold
            else ""
        )
        age = f"{minutes:.1f} min" if minutes is not None else "unknown (no signal observed)"
        phases = re.findall(r"\bphase=(?:'([^']*)'|\"([^\"]*)\"|(\S+))", log)
        phase = (
            next((part for part in phases[-1] if part), "unknown")
            if phases
            else heartbeat.get("phase", "unknown")
        )
        repos = status.get("repos", [])
        current = (
            next((row for row in repos if isinstance(row, dict) and row.get("name") == repo), None)
            if isinstance(repos, list)
            else None
        )
        status_text = json.dumps(
            current if current is not None else status, ensure_ascii=True, separators=(",", ":")
        )
        lines = [
            f"{shard} {position} repo={repo} phase={phase}{stalled}",
            heartbeat_line(heartbeat),
            f"SCAN_PROGRESS / SCAN_PHASE_PROGRESS / SCAN_PHASE last change: {age}",
            f"stall-watchdog dumps in uploaded log: {log.count('MetricGuard stall watchdog')} | last 8 MiB maximum",
            f"repo_status: {status_text}",
        ]
        rows = slowest(census, repo)
        lines.append("Slowest tasks for current repository:")
        lines.extend(
            f"  {row['elapsed_ms'] / 1000:.3f}s {row.get('task_type', '?')} {row.get('file', '?')}"
            for row in rows
        )
        lines.extend(["  (no slow-task census uploaded)"] if not rows else [])
        return lines


def draw_header(lines: list[str], *, initial: bool = False) -> None:
    width, height = shutil.get_terminal_size((80, 24))
    count = min(12, max(1, height - 3))
    header = [clean(line).replace("\n", " ")[: max(1, width - 1)] for line in lines[:count]]
    header += [""] * (count - len(header))
    if sys.stdout.isatty():
        if initial:
            sys.stdout.write(f"\x1b[2J\x1b[H\x1b[{count + 1};{height}r\x1b[{count + 1};1H")
        sys.stdout.write("\x1b7\x1b[H")
        for line in header:
            sys.stdout.write("\x1b[2K" + line + "\r\n")
        sys.stdout.write("\x1b8")
    else:
        print("\n".join(header).rstrip())
    sys.stdout.flush()


def main() -> int:
    from rich.console import Console
    from rich.live import Live
    from rich.text import Text

    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("mode", choices=("scan", "dashboard", "census", "tail", "stacks"))
    parser.add_argument("round")
    parser.add_argument("region")
    parser.add_argument("shard")
    parser.add_argument(
        "--bucket", default=os.environ.get("MG_SCAN_S3_BUCKET", "metricguard-mega-scans-REDACTED")
    )
    parser.add_argument("--poll", type=float, default=None)
    args = parser.parse_args()
    if args.poll is None:
        args.poll = float(
            os.environ.get("MG_TAIL_POLL_SECONDS", "5" if args.mode in ("scan", "dashboard") else "10")
        )
    if args.poll <= 0:
        parser.error("poll must be positive")
    threshold = float(os.environ.get("MG_CENSUS_STUCK_MINUTES", "10"))
    missing_seconds = float(os.environ.get("MG_TAIL_MISSING_MARKER_SECONDS", "900"))
    if missing_seconds <= 0:
        parser.error("MG_TAIL_MISSING_MARKER_SECONDS must be positive")
    prefix = f"s3://{args.bucket}/{args.round}/shard-{args.shard}"
    cache = ObjectCache(prefix, args.region)
    transport = ShardTransport(args.shard, args.round, args.region)
    if args.mode == "scan":
        def terminate(signum: int, _frame: Any) -> None:
            raise SystemExit(128 + signum)

        previous_handler = signal.signal(signal.SIGTERM, terminate)
        try:
            return tail_wrapper(args, cache, transport, scan_terminal=True)
        except KeyboardInterrupt:
            print("\n⚠️  Scan interrupted by user.", file=sys.stderr, flush=True)
            return 130
        finally:
            signal.signal(signal.SIGTERM, previous_handler)
    if args.mode == "tail":
        return tail_wrapper(args, cache, transport)
    if args.mode == "stacks":
        return stacks(cache, transport)
    direct_previous: dict[str, bytes] = {}
    wrapper_delta = LogDelta()
    scan_lines = ScanLines(
        os.environ.get("MG_TAIL_FILTER", "all") if args.mode == "dashboard" else "all",
        separators=args.mode != "census",
    )
    live = None
    live_console = Console()
    header = CensusHeader()
    fallback_shown = False
    initial = True
    last_terminal_size = None
    missing_polls = 0
    last_activity = time.monotonic()
    fallback_renderer: subprocess.Popen[bytes] | None = None
    renderer_attempted = False

    def stop_fallback_renderer() -> None:
        nonlocal fallback_renderer
        if fallback_renderer is None:
            return
        if fallback_renderer.stdin is not None:
            with contextlib.suppress(OSError):
                fallback_renderer.stdin.close()
        # Drain logs accepted before the first dashboard snapshot as well.
        fallback_renderer.wait()
        fallback_renderer = None

    try:
        while True:
            if cache.poll():
                last_activity = time.monotonic()
            direct = transport.snapshot() if transport.probe() else None
            transport.report("ssm" if direct is not None else "s3")
            if direct is not None and direct != direct_previous:
                last_activity = time.monotonic()
            direct_previous = direct or {}

            def get(key: str) -> bytes | None:
                return direct[key] if direct is not None and key in direct else cache.get(key)

            state = mapping(get("ui_state.json"))
            heartbeat = mapping(get("heartbeat.json"))
            status = mapping(get("repo_status.json"))
            wrapper = get(f"shard-{args.shard}.live.log")
            if wrapper is None:
                wrapper = get(f"shard-{args.shard}.log")
            wrapper_text = clean((wrapper or b"").decode("utf-8", errors="replace"))
            banners = list(BANNER.finditer(wrapper_text))
            position = (
                f"[{banners[-1][1]}/{banners[-1][2]}]" if banners else "[position unavailable]"
            )
            repo = heartbeat.get("repo") or (
                banners[-1][3] if banners else state.get("target", "unknown")
            )
            if direct is None and hasattr(cache, "scan_pair"):
                log_data, log_meta = cache.scan_pair(scan_lines.stream.version)
            else:
                log_data = get("current.scan_log")
                log_meta = mapping(get("current.scan_log.meta.json"))
            scan_lines.stream.observe(
                log_meta, heartbeat, state, str(repo), mapping(get("current_scan_log.json"))
            )
            terminal = scan_lines.stream.terminal(cache)
            marker, result = terminal if terminal is not None else ("", None)
            if result is not None:
                log_data, log_meta = terminal_log_pair(cache, log_data, log_meta, scan_lines.stream)
                scan_lines.stream.match(log_meta, advance=True)
                terminal = scan_lines.stream.terminal(cache)
                marker, result = terminal if terminal is not None else ("", None)
                if terminal is None:
                    log_data, log_meta = None, {}
            feed_meta = log_meta
            if args.mode == "census" and log_data is not None and not log_meta and result is None:
                # Preserve legacy census support, before the shared byte drain.
                feed_meta = {"repo": repo, "sha256": hashlib.sha256(log_data).hexdigest()}
            scan_text = scan_lines.feed_ordered(
                cache, log_data, feed_meta, direct=direct, final=result is not None
            )
            if result == 0 and scan_lines.stream.coverage_status == "unavailable":
                marker = ""  # Coverage must be reconciled before displaying success.
            repo = scan_lines.stream.key[0] or repo
            if (
                heartbeat.get("repo") != repo
                or scan_lines.stream.retired(attempt_key(heartbeat))
                or (
                    scan_lines.stream.version is not None and not scan_lines.stream.match(heartbeat)
                )
            ):
                heartbeat = {}
            last_state = scan_lines.stream.shown_frame
            if args.mode == "dashboard" and last_state:
                stop_fallback_renderer()
                stream = io.StringIO()
                console = Console(
                    file=stream,
                    width=shutil.get_terminal_size((80, 24)).columns,
                    force_terminal=sys.stdout.isatty(),
                    color_system="auto",
                )
                # The producer's typed summary is captured after printing to
                # the scan log. That log owns final presentation; the retained
                # dashboard may show status, but must not replay the summary.
                completed_summary = (
                    bool(scan_lines.delta.deferred)
                    or (result is not None and scan_lines.stream.terminal_log_complete)
                    or last_state.get("state") in ("finished", "failed")
                    and isinstance(last_state.get("summary"), dict)
                )
                if not completed_summary:
                    console.print(
                        f"{args.shard} {position} current repository: {repo} {marker}", markup=False
                    )
                    render_dashboard(last_state, console)
                text = scan_text
                if sys.stdout.isatty():
                    if live is None:
                        live = Live(
                            console=live_console,
                            auto_refresh=False,
                            redirect_stdout=False,
                            redirect_stderr=False,
                            vertical_overflow="crop",
                            transient=True,
                        )
                        live.start()
                    if text:
                        live_console.print(Text(text, end=""), end="", soft_wrap=True)
                    live.update(Text.from_ansi(stream.getvalue().rstrip("\n")), refresh=True)
                else:
                    sys.stdout.write(text + stream.getvalue())
            elif args.mode == "dashboard":
                if live is not None:
                    live.update(Text(""), refresh=True)
                if not fallback_shown:
                    print(
                        "ui_state.json unavailable (older round or first repository not started); showing S3 log fallback."
                    )
                    fallback_shown = True
                text = scan_text + wrapper_delta.feed(
                    wrapper or b"", "wrapper", final=result is not None
                )
                text = "\n".join(line for line in text.splitlines() if not CHATTER.match(line)) + (
                    "\n" if text else ""
                )
                if sys.stdout.isatty() and not renderer_attempted:
                    renderer_attempted = True
                    try:
                        fallback_renderer = subprocess.Popen(
                            [
                                sys.executable,
                                str(ROOT / "scripts/ec2/tail_progress_renderer.py"),
                                "--shard",
                                args.shard,
                            ],
                            stdin=subprocess.PIPE,
                        )
                    except OSError:
                        fallback_renderer = None
                if fallback_renderer is not None and fallback_renderer.stdin is not None:
                    try:
                        fallback_renderer.stdin.write(text.encode("utf-8"))
                        fallback_renderer.stdin.flush()
                    except OSError:
                        stop_fallback_renderer()
                        sys.stdout.write(text)
                else:
                    sys.stdout.write(text)
            else:
                data, meta = log_data, log_meta
                census = get("scan_task_slow_census.jsonl")
                log = (
                    clean((data or b"").decode("utf-8", errors="replace"))
                    if data is not None
                    else wrapper_text
                )
                valid = (not meta or coherent_log(data, meta)) and (
                    scan_lines.stream.version is None or scan_lines.stream.match(meta)
                )
                source_repo = str(meta.get("repo", repo))
                current_log = (data is None and scan_lines.stream.version is None) or (
                    valid and source_repo == str(repo)
                )
                lines = header.lines(
                    args.shard,
                    heartbeat,
                    status,
                    log if current_log else "",
                    census,
                    str(repo),
                    position,
                    threshold,
                )
                if not current_log:
                    lines.append(
                        f"Last log source: {source_repo}; waiting for matching current-repo metadata"
                    )
                if data is None:
                    lines.append(
                        "current.scan_log unavailable (an older round, or no repository scan started); wrapper heartbeat/watchdog fallback"
                    )
                terminal_size = shutil.get_terminal_size((80, 24))
                draw_header(lines, initial=initial or terminal_size != last_terminal_size)
                last_terminal_size = terminal_size
                # Drain accepted pending bytes even if the final log is absent.
                sys.stdout.write(scan_text)
                if data is None:
                    text = wrapper_delta.feed(wrapper or b"", "wrapper", final=result is not None)
                    sys.stdout.write(
                        "\n".join(
                            line
                            for line in text.splitlines()
                            if any(
                                token in line
                                for token in (
                                    "SCAN_WRAPPER_HEARTBEAT",
                                    "SCAN_WRAPPER_PHASE",
                                    "SCAN_WRAPPER_PROCESS",
                                    "MetricGuard stall watchdog",
                                    "SCAN_RESULT",
                                )
                            )
                        )
                        + ("\n" if text else "")
                    )
            sys.stdout.flush()
            initial = False
            if result is not None:
                stop_fallback_renderer()
                if live is not None:
                    live.stop()
                    live = None
                if scan_text and not scan_text.endswith("\n"):
                    sys.stdout.write("\n")  # Status separator, outside the canonical transcript.
                if marker:
                    print(f"{args.shard}: {scan_lines.stream.terminal_description(marker)}")
                return scan_lines.stream.terminal_exit(result)
            unreadable = scan_lines.stream.expired_terminal_read(cache, missing_seconds)
            if unreadable:
                stop_fallback_renderer()
                if live is not None:
                    live.stop()
                    live = None
                sys.stdout.write(scan_lines.finish())
                sys.stdout.flush()
                print(terminal_read_error(args.shard, unreadable, missing_seconds), file=sys.stderr)
                return 2
            # Finalize may precede marker publication by minutes of bounded
            # retries. Only an unchanged source generation starts this grace.
            quiet = time.monotonic() - last_activity >= missing_seconds
            missing_polls = missing_polls + 1 if quiet else 0
            if missing_polls >= 3:
                print(
                    f"ERROR: {args.shard}: no S3 activity for {missing_seconds:g}s; "
                    "terminal S3 marker missing (status unavailable).",
                    file=sys.stderr,
                )
                return 2
            time.sleep(args.poll)
    finally:
        stop_fallback_renderer()
        if live is not None:
            live.stop()
        if args.mode == "census" and sys.stdout.isatty():
            sys.stdout.write("\x1b[r\x1b[999;1H\n")
            sys.stdout.flush()


if __name__ == "__main__":
    try:
        exit_code = main()
    except Exception as exc:  # noqa: BLE001 - viewer failures have a distinct diagnostic/exit
        print(f"ERROR: shard viewer: {type(exc).__name__}: {exc}", file=sys.stderr)
        exit_code = 3
    raise SystemExit(exit_code)
