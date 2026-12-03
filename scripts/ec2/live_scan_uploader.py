#!/usr/bin/env python3
"""Best-effort live scan sidecars, outside the user-data budget.

All aws children have bounded lifetimes and detached stdout/stderr. SIGTERM
cancels an in-flight copy and the interruptible poll, so no orphaned sleep or
copy can keep the shard's log pipe open. A failed copy is retried next poll.
"""

from __future__ import annotations

import argparse
import base64
import hashlib
import json
import os
import signal
import subprocess
import tempfile
import time
from pathlib import Path
from typing import Any

LOG_LIMIT = 8 * 1024 * 1024


def attempt_identity(value: Any) -> dict[str, Any] | None:
    if (
        isinstance(value, dict)
        and isinstance(value.get("repo"), str)
        and value["repo"]
        and all(type(value.get(key)) is int and value[key] > 0 for key in ("attempt", "sequence"))
    ):
        return {key: value[key] for key in ("repo", "attempt", "sequence")}
    return None


def final_log_receipt(guard: Path, identity: dict[str, Any]) -> dict[str, Any]:
    """Hash one stable final log, including bytes outside the live window."""
    path = guard / "current_scan_log.json"
    before = path.read_bytes()
    pointer = json.loads(before)
    if attempt_identity(pointer.get("attempt_identity")) != identity:
        raise ValueError("terminal log identity changed")
    with Path(pointer["path"]).open("rb") as stream:
        first = os.fstat(stream.fileno())
        digest = hashlib.sha256()
        while chunk := stream.read(1024 * 1024):
            digest.update(chunk)
        last = os.fstat(stream.fileno())
    if (
        any(getattr(first, k) != getattr(last, k) for k in
            ("st_dev", "st_ino", "st_size", "st_mtime_ns", "st_ctime_ns"))
        or path.read_bytes() != before
    ):
        raise ValueError("terminal log changed while hashing")
    key = pointer.get("canonical_log", f"mg_{identity['repo']}.scan_log")
    if not isinstance(key, str) or Path(key).name != key or not key.endswith(".scan_log"):
        raise ValueError("invalid canonical log name")
    return {
        "status": "available", "canonical_log": key,
        "total_bytes": last.st_size, "sha256": digest.hexdigest(),
        "shard_attempt": os.environ.get("MG_SCAN_ATTEMPT_ID", ""),
    }


class LiveUploader:
    def __init__(self, prefix: str, region: str, guard: Path, census: Path) -> None:
        self.prefix, self.region, self.guard, self.census = prefix, region, guard, census
        self.sent: dict[str, str] = {}
        self.history: dict[tuple[int, int], int] = {}
        self.stopping = False
        self.child: subprocess.Popen[bytes] | None = None
        # The last versioned pointer whose window this uploader published,
        # and how many polls its final window has been retried.
        self.published: dict[str, Any] | None = None
        self.final_retries = 0

    def cancel(self, *_: Any) -> None:
        # Python signal handlers run on the main thread: never acquire a lock
        # (including Event.set) or wait for a child from this handler.
        self.stopping = True

    def kill_copy(self) -> None:
        if self.child is not None:
            try:
                os.killpg(self.child.pid, signal.SIGKILL)
            except ProcessLookupError:
                return

    def upload(self, key: str, data: bytes) -> bool:
        digest = hashlib.sha256(data).hexdigest()
        if self.sent.get(key) == digest:
            return True
        if self.stopping:
            return False
        try:
            with tempfile.NamedTemporaryFile(dir=self.guard) as stream:
                stream.write(data)
                stream.flush()
                self.child = subprocess.Popen(
                    [
                        "aws",
                        "s3",
                        "cp",
                        stream.name,
                        f"{self.prefix}/{key}",
                        "--region",
                        self.region,
                        "--only-show-errors",
                        "--cli-connect-timeout",
                        "3",
                        "--cli-read-timeout",
                        "5",
                    ],
                    stdin=subprocess.DEVNULL,
                    stdout=subprocess.DEVNULL,
                    stderr=subprocess.DEVNULL,
                    start_new_session=True,
                )
                try:
                    deadline = time.monotonic() + 10
                    while self.child.poll() is None:
                        if self.stopping or time.monotonic() >= deadline:
                            self.kill_copy()
                            self.child.wait(timeout=1)
                            return False
                        time.sleep(0.02)
                    rc = self.child.wait(timeout=1)
                finally:
                    self.child = None
            if rc == 0:
                self.sent[key] = digest
                return True
        except (OSError, subprocess.TimeoutExpired):
            # Optional telemetry only; never affect the scan or its terminal marker.
            return False
        return False

    def publish_history(
        self, identity: dict[str, Any], path: Path, offset: int, unchanged: Any = None,
    ) -> bool | None:
        """Publish immutable, attempt-bound blocks before the moving window.

        Each historical byte is read/uploaded once, allowing arbitrary late
        joins to begin at zero without quadratic sync. None: a block changed
        under the reader (retry the whole poll). False: a copy failed.
        """
        history_id = (identity["sequence"], identity["attempt"])
        for start in range(self.history.get(history_id, 0), offset, LOG_LIMIT):
            key = f"attempt-{identity['sequence']}-{identity['attempt']}.{start}.scan_log"
            with path.open("rb") as source:
                source.seek(start)
                chunk = source.read(LOG_LIMIT)
            if len(chunk) != LOG_LIMIT or (unchanged is not None and not unchanged()):
                return None
            historical = json.dumps({
                "schema_version": "metricguard.log_window.v1",
                "metadata": {"repo": identity["repo"], "attempt_identity": identity,
                             "offset": start, "log_key": key,
                             "sha256": hashlib.sha256(chunk).hexdigest()},
                "data_base64": base64.b64encode(chunk).decode("ascii"),
            }, sort_keys=True).encode()
            if not self.upload(key, historical):
                return False  # Retry the missing block first on the next poll.
            self.history[history_id] = start + LOG_LIMIT
        return True

    def publish_final_window(self, pointer: dict[str, Any]) -> bool:
        """Publish a finished scan's own last window before its successor's pointer.

        The shard wrapper reserves the next pointer only after the previous
        scan has exited, so the previous log file is complete. Its final bytes
        are often written after this uploader's last poll of that pointer.
        """
        identity = attempt_identity(pointer.get("attempt_identity"))
        if identity is None:
            return True
        try:
            path = Path(pointer["path"])
            with path.open("rb") as stream:
                size = os.fstat(stream.fileno()).st_size
                offset = max(0, size - LOG_LIMIT)
                stream.seek(offset)
                data = stream.read(LOG_LIMIT)
            if not self.publish_history(identity, path, offset):
                return False
        except (OSError, KeyError, TypeError, ValueError):
            return True  # Its log is gone; the successor is not held for it.
        key = f"attempt-{identity['sequence']}-{identity['attempt']}.scan_log"
        metadata = {
            "repo": pointer["repo"], "started_at": pointer["started_at"], "offset": offset,
            "total_bytes": offset + len(data), "sha256": hashlib.sha256(data).hexdigest(),
            "limit_bytes": LOG_LIMIT, "attempt_identity": identity, "log_key": key,
        }
        return self.upload(key, json.dumps({
            "schema_version": "metricguard.log_window.v1", "metadata": metadata,
            "data_base64": base64.b64encode(data).decode("ascii"),
        }, sort_keys=True).encode())

    def poll(self) -> None:
        for path, key in (
            (self.guard / "ui_state.json", "ui_state.json"),
            (self.census, "scan_task_slow_census.jsonl"),
        ):
            try:
                self.upload(key, path.read_bytes())
            except OSError:
                continue
        try:
            pointer_path = self.guard / "current_scan_log.json"
            pointer_bytes = pointer_path.read_bytes()
            pointer = json.loads(pointer_bytes)
            if not isinstance(pointer, dict):
                return  # malformed snapshot: retry on the next poll
            identity = attempt_identity(pointer.get("attempt_identity"))
            if "attempt_identity" in pointer and (
                identity is None or identity["repo"] != pointer["repo"]
            ):
                return
            path = Path(pointer["path"])
            with path.open("rb") as stream:
                size = os.fstat(stream.fileno()).st_size
                offset = max(0, size - LOG_LIMIT)
                stream.seek(offset)
                data = stream.read(LOG_LIMIT)
            if pointer_path.read_bytes() != pointer_bytes:
                return  # retry; never pair bytes with a successor's identity
            previous = self.published
            if (
                identity is not None and previous is not None
                and attempt_identity(previous.get("attempt_identity")) != identity
            ):
                # Its final window precedes the successor's pointer. A failing
                # copy is retried for a few polls, never forever.
                if not self.publish_final_window(previous) and self.final_retries < 3:
                    self.final_retries += 1
                    return
                self.published, self.final_retries = None, 0
            if identity is not None and self.publish_history(
                identity, path, offset, lambda: pointer_path.read_bytes() == pointer_bytes,
            ) is None:
                return
            metadata = json.dumps(
                {
                    "repo": pointer["repo"],
                    "started_at": pointer["started_at"],
                    "offset": offset,
                    "total_bytes": offset + len(data),
                    "sha256": hashlib.sha256(data).hexdigest(),
                    "limit_bytes": LOG_LIMIT,
                    **(
                        {
                            "attempt_identity": identity,
                            "log_key": f"attempt-{identity['sequence']}-{identity['attempt']}.scan_log",
                        }
                        if identity is not None
                        else {}
                    ),
                },
                sort_keys=True,
            ).encode()
            if identity is not None:
                self.upload("current_scan_log.json", pointer_bytes)
                try:
                    heartbeat_bytes = (self.guard / "heartbeat.json").read_bytes()
                except OSError:
                    # The guard may not have published its first heartbeat yet.
                    heartbeat_bytes = None
                if heartbeat_bytes is not None:
                    self.upload("heartbeat.json", heartbeat_bytes)
            if identity is not None:
                # The object key binds bytes to their attempt atomically with
                # the PUT. Equal bytes from another attempt cannot satisfy it.
                key = f"attempt-{identity['sequence']}-{identity['attempt']}.scan_log"
                window = json.dumps(
                    {
                        "schema_version": "metricguard.log_window.v1",
                        "metadata": json.loads(metadata),
                        "data_base64": base64.b64encode(data).decode("ascii"),
                    },
                    sort_keys=True,
                ).encode()
                if not self.upload(key, window):
                    return
                self.published = pointer
            if self.upload("current.scan_log", data):
                self.upload("current.scan_log.meta.json", metadata)
        except (OSError, ValueError, KeyError, TypeError):
            return


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("prefix")
    parser.add_argument("region")
    parser.add_argument("--guard", type=Path, default=Path(tempfile.gettempdir()) / "mg_guard")
    parser.add_argument(
        "--census", type=Path, default=Path("/opt/MetricGuard/scan_task_slow_census.jsonl")
    )
    parser.add_argument("--interval", type=float, default=10)
    parser.add_argument("--once", action="store_true", help="one final best-effort publication")
    args = parser.parse_args()
    uploader = LiveUploader(args.prefix, args.region, args.guard, args.census)
    signal.signal(signal.SIGTERM, uploader.cancel)
    signal.signal(signal.SIGINT, uploader.cancel)
    parent = os.getppid()
    while not uploader.stopping and os.getppid() == parent:
        uploader.poll()
        if args.once:
            break
        deadline = time.monotonic() + args.interval
        while not uploader.stopping and time.monotonic() < deadline:
            time.sleep(min(0.05, max(0, deadline - time.monotonic())))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
