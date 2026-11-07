#!/usr/bin/env python3
"""Best-effort live scan sidecars, outside the user-data budget.

All aws children have bounded lifetimes and detached stdout/stderr. SIGTERM
cancels an in-flight copy and the interruptible poll, so no orphaned sleep or
copy can keep the shard's log pipe open. A failed copy is retried next poll.
"""

from __future__ import annotations

import argparse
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


class LiveUploader:
    def __init__(self, prefix: str, region: str, guard: Path, census: Path) -> None:
        self.prefix, self.region, self.guard, self.census = prefix, region, guard, census
        self.sent: dict[str, str] = {}
        self.stopping = False
        self.child: subprocess.Popen[bytes] | None = None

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
            pointer = json.loads((self.guard / "current_scan_log.json").read_text())
            path = Path(pointer["path"])
            with path.open("rb") as stream:
                size = os.fstat(stream.fileno()).st_size
                offset = max(0, size - LOG_LIMIT)
                stream.seek(offset)
                data = stream.read(LOG_LIMIT)
            metadata = json.dumps(
                {
                    "repo": pointer["repo"],
                    "started_at": pointer["started_at"],
                    "offset": offset,
                    "total_bytes": offset + len(data),
                    "sha256": hashlib.sha256(data).hexdigest(),
                    "limit_bytes": LOG_LIMIT,
                },
                sort_keys=True,
            ).encode()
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
