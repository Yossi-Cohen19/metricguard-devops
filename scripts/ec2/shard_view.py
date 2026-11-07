#!/usr/bin/env python3
"""S3-only dashboard and census viewers, including legacy-round fallback."""

from __future__ import annotations

import argparse
import contextlib
import hashlib
import importlib
import io
import json
import os
import re
import shutil
import subprocess
import sys
import tempfile
import time
from datetime import datetime
from pathlib import Path
from typing import Any

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT))
try:
    metricguard = importlib.import_module("metricguard")
    assert Path(metricguard.__file__).resolve().is_relative_to(ROOT)
    render_dashboard = importlib.import_module("metricguard.ux.ui_state").render_dashboard
except Exception as exc:  # noqa: BLE001 - import/bootstrap failures are viewer crashes too
    print(f"ERROR: shard viewer: {type(exc).__name__}: {exc}", file=sys.stderr)
    raise SystemExit(3) from exc

ANSI = re.compile(
    r"\x1b\[[0-?]*[ -/]*[@-~]|\x1b\][^\x07]*?(?:\x07|\x1b\\)|\x1b[()][0-9A-Za-z]|\x1b[78c]"
)
BANNER = re.compile(r"\[(\d+)/(\d+)\]\s+Scanning:\s+(\S+)")
PROGRESS = re.compile(r"\b(?:SCAN_PROGRESS|SCAN_PHASE_PROGRESS|SCAN_PHASE)\b")
CHATTER = re.compile(
    r"^(?:Completed [0-9.]+ [A-Za-z]+/[0-9.]+ [A-Za-z]+ .*remaining\r? ?upload: .*|upload: .+ to s3://.+)$"
)
MARKERS = (("_SPOT_INTERRUPTED", 4), ("_UPLOAD_FAILED", 1), ("_FAILED", 1), ("_DONE", 0))
# Clock-only changes in a worker heartbeat are not evidence of completed work.
_VOLATILE_PROGRESS = re.compile(
    r"\b(?:timestamp|eta|phase_elapsed_s|elapsed_seconds|elapsed_s|elapsed)=(?:'[^']*'|\"[^\"]*\"|\S+)"
    r"|\b(?:delta|total)=[0-9.]+s\b"
)


def progress_signature(line: str) -> str:
    return " ".join(_VOLATILE_PROGRESS.sub("", line).split())


def clean(text: str) -> str:
    return ANSI.sub("", text).replace("\x00", "").replace("\r", "")


def mapping(data: bytes | None) -> dict[str, Any]:
    try:
        value = json.loads(data or b"null")
        return value if isinstance(value, dict) else {}
    except (ValueError, UnicodeError):
        return {}


class ObjectCache:
    """One S3 inventory per poll; fetch changed sidecars and log byte ranges only."""

    def __init__(self, prefix: str, region: str) -> None:
        self.bucket, self.prefix = prefix.removeprefix("s3://").split("/", 1)
        self.prefix += "/"
        self.region = region
        self.objects: dict[str, Any] = {}
        self.data: dict[str, bytes] = {}
        self.seen: dict[str, Any] = {}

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
        if result is None or result.returncode:
            return False
        listing = mapping(result.stdout)
        rows = listing.get("Contents", [])
        if not isinstance(rows, list):
            return False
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
            and "/" not in row["Key"][len(self.prefix) :]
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
                return self.data.get(key)
            payload = Path(output.name).read_bytes()
        if append and not payload.startswith(old[overlap_start:]):
            # A replacement can be larger too. Verify an overlap before joining
            # bytes from two generations; retry the full object on rotation.
            self.seen.pop(key, None)
            return self.get(key)
        self.data[key] = old[:overlap_start] + payload if append else payload
        self.seen[key] = stamp
        return self.data[key]


class LogDelta:
    """Track uploaded byte offsets; also handle legacy full files and rolling tails."""

    def __init__(self) -> None:
        self.identity = ""
        self.previous = b""
        self.end = 0
        self.pending = b""

    def feed(
        self, data: bytes, identity: str, offset: int | None = None, *, final: bool = False
    ) -> str:
        if identity != self.identity:
            self.identity, self.previous, self.end, self.pending = identity, b"", 0, b""
        if offset is not None:
            if offset > self.end and self.previous:
                gap = f"[log bytes {self.end}..{offset} unavailable: live upload retains the last 8 MiB]\n".encode()
                self.pending += gap
            start = max(0, self.end - offset)
            addition = data[start:]
            self.end = offset + len(data)
        elif data.startswith(self.previous):
            addition = data[len(self.previous) :]
        elif data == self.previous:
            addition = b""
        else:
            anchor = self.previous[-65536:]
            overlap = data.find(anchor) if anchor else -1
            addition = data[overlap + len(anchor) :] if overlap >= 0 else data
        self.previous = data
        self.pending += addition
        split = len(self.pending) if final else self.pending.rfind(b"\n") + 1
        emitted, self.pending = self.pending[:split], self.pending[split:]
        return clean(emitted.decode("utf-8", errors="replace"))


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

    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("mode", choices=("dashboard", "census"))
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
            os.environ.get("MG_TAIL_POLL_SECONDS", "5" if args.mode == "dashboard" else "10")
        )
    if args.poll <= 0:
        parser.error("poll must be positive")
    threshold = float(os.environ.get("MG_CENSUS_STUCK_MINUTES", "10"))
    missing_seconds = float(os.environ.get("MG_TAIL_MISSING_MARKER_SECONDS", "900"))
    if missing_seconds <= 0:
        parser.error("MG_TAIL_MISSING_MARKER_SECONDS must be positive")
    prefix = f"s3://{args.bucket}/{args.round}/shard-{args.shard}"
    cache = ObjectCache(prefix, args.region)
    current_delta, wrapper_delta = LogDelta(), LogDelta()
    header = CensusHeader()
    last_state: dict[str, Any] = {}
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
        try:
            fallback_renderer.wait(timeout=2)
        except subprocess.TimeoutExpired:
            fallback_renderer.kill()
            fallback_renderer.wait(timeout=2)
        fallback_renderer = None

    try:
        while True:
            if cache.poll():
                last_activity = time.monotonic()
            state_bytes = cache.get("ui_state.json")
            last_state = mapping(state_bytes) or last_state
            heartbeat = mapping(cache.get("heartbeat.json"))
            status = mapping(cache.get("repo_status.json"))
            wrapper = cache.get(f"shard-{args.shard}.live.log")
            if wrapper is None:
                wrapper = cache.get(f"shard-{args.shard}.log")
            wrapper_text = clean((wrapper or b"").decode("utf-8", errors="replace"))
            banners = list(BANNER.finditer(wrapper_text))
            position = (
                f"[{banners[-1][1]}/{banners[-1][2]}]" if banners else "[position unavailable]"
            )
            repo = heartbeat.get("repo") or (
                banners[-1][3] if banners else last_state.get("target", "unknown")
            )
            marker, result = "", None
            for name, code in MARKERS:
                if name in cache.objects:
                    marker, result = name, code
                    break
            if args.mode == "dashboard" and last_state:
                stop_fallback_renderer()
                stream = io.StringIO()
                console = Console(
                    file=stream,
                    width=shutil.get_terminal_size((80, 24)).columns,
                    force_terminal=sys.stdout.isatty(),
                    color_system="auto",
                )
                console.print(
                    f"{args.shard} {position} current repository: {repo} {marker}", markup=False
                )
                if repo != last_state.get("target"):
                    console.print(
                        f"Last dashboard: {last_state.get('target', 'unknown')} (between repositories)",
                        markup=False,
                    )
                render_dashboard(last_state, console)
                if sys.stdout.isatty():
                    sys.stdout.write("\x1b[2J\x1b[H")
                sys.stdout.write(stream.getvalue())
            elif args.mode == "dashboard":
                if not fallback_shown:
                    print(
                        "ui_state.json unavailable (older round or first repository not started); showing S3 log fallback."
                    )
                    fallback_shown = True
                text = wrapper_delta.feed(wrapper or b"", "wrapper", final=result is not None)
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
                data = cache.get("current.scan_log")
                meta = mapping(cache.get("current.scan_log.meta.json"))
                census = cache.get("scan_task_slow_census.jsonl")
                log = (
                    clean((data or b"").decode("utf-8", errors="replace"))
                    if data is not None
                    else wrapper_text
                )
                valid = not meta or meta.get("sha256") == hashlib.sha256(data or b"").hexdigest()
                source_repo = str(meta.get("repo", repo))
                current_log = data is None or (valid and source_repo == str(repo))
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
                        "current.scan_log unavailable: older round; wrapper heartbeat/watchdog fallback"
                    )
                terminal_size = shutil.get_terminal_size((80, 24))
                draw_header(lines, initial=initial or terminal_size != last_terminal_size)
                last_terminal_size = terminal_size
                if data is not None:
                    if valid:
                        identity = f"{meta.get('repo', repo)}:{meta.get('started_at', '')}"
                        text = current_delta.feed(
                            data, identity, meta.get("offset"), final=result is not None
                        )
                        sys.stdout.write(text)
                    elif result is not None:
                        # A best-effort final copy may outlive its metadata.
                        # Flush available terminal bytes by content overlap;
                        # do not attribute that unverified log to the new repo.
                        identity = current_delta.identity or f"{repo}:terminal-log"
                        sys.stdout.write(current_delta.feed(data, identity, final=True))
                else:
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
                print(f"{args.shard}: {marker}")
                return result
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
