#!/usr/bin/env python3
"""Local Rich progress footer for EC2 shard tails.

Reads a shard tail stream on stdin (either the wrapper shard log from
tail_shard.sh or the per-repo .scan_log stream from tail_live_shard.sh),
passes every line through unchanged, and keeps a one-line Rich progress bar
pinned under the stream, fed by the line-oriented progress markers the fleet
already emits (SCAN_WRAPPER_HEARTBEAT / SCAN_PHASE worker_progress /
SCAN_RESULT / the [k/n] Scanning banners).

Local viewer ONLY: no engine, launcher, or user-data bytes are involved.
When stdout is not a TTY (and --force is absent) it degrades to a pure
pass-through so redirected captures stay byte-clean.
"""

from __future__ import annotations

import argparse
import re
import sys

_ANSI_RE = re.compile(r"\x1b\[[0-9;?]*[A-Za-z]|\x1b[()][0-9A-Za-z]|\x1bc")
_TOKEN_RE = re.compile(r"([A-Za-z_][A-Za-z0-9_]*)=('(?:\\.|[^'\\])*'|\"(?:\\.|[^\"\\])*\"|[^\s]+)")
_BANNER_RE = re.compile(r"\[(\d+)/(\d+)\]\s+Scanning:\s+(\S+)")


def _clean(raw: str) -> str:
    return _ANSI_RE.sub("", raw.replace("\x00", "")).rstrip("\r\n")


def _to_int(value: str) -> int | None:
    try:
        return int(float(value))
    except ValueError:
        return None


class ShardState:
    def __init__(self, shard: str) -> None:
        self.shard = shard
        self.repo = "-"
        self.idx = 0
        self.total_repos = 0
        self.phase = "starting"
        self.completed = 0
        self.tasks_total = 0
        self.semgrep = 0
        self.dfa = 0
        self.ssa = 0
        self.elapsed_s = 0
        self.done_repos: int = 0
        self.last_result = ""

    def feed(self, line: str) -> bool:
        """Update state from one cleaned line; True if anything changed."""
        banner = _BANNER_RE.search(line)
        if banner:
            self.idx = int(banner.group(1))
            self.total_repos = int(banner.group(2))
            self.repo = banner.group(3)
            self.phase = "clone/setup"
            self.completed = self.tasks_total = 0
            self.semgrep = self.dfa = self.ssa = 0
            self.elapsed_s = 0
            return True

        toks: dict[str, str] = {}
        changed = False
        if (
            "SCAN_WRAPPER_HEARTBEAT" in line
            or "SCAN_WRAPPER_PHASE" in line
            or "SCAN_PROGRESS" in line
            or "SCAN_PHASE" in line
            or "SCAN_RESULT" in line
        ):
            toks = {key: value.strip("\"\'") for key, value in _TOKEN_RE.findall(line)}
        if not toks:
            return False

        repo = toks.get("repo")
        if repo and repo != self.repo and "SCAN_WRAPPER" in line:
            self.repo = repo
            changed = True

        if "SCAN_PROGRESS" in line:
            self.phase = "Scanning"
            changed = True
        completed = toks.get("completed", "")
        if "/" in completed:
            done, total = completed.split("/", 1)
            if _to_int(done) is not None and _to_int(total) is not None:
                self.completed, self.tasks_total = int(done), int(total)
                changed = True
        phase = toks.get("phase")
        if phase:
            self.phase = phase
            changed = True

        for key, attr in (
            ("completed", "completed"),
            ("tasks_total", "tasks_total"),
            ("semgrep_done", "semgrep"),
            ("dfa_done", "dfa"),
            ("ssa_done", "ssa"),
        ):
            val = _to_int(toks.get(key, ""))
            if val is not None:
                setattr(self, attr, val)
                changed = True

        for key in ("phase_elapsed_s", "total", "elapsed"):
            raw = toks.get(key)
            if raw is not None:
                val = _to_int(raw.rstrip("s"))
                if val is not None:
                    self.elapsed_s = val
                    changed = True
                break

        if "SCAN_RESULT" in line and repo:
            findings = toks.get("findings", "?")
            elapsed = toks.get("elapsed", "?")
            status = toks.get("status", "?")
            self.done_repos += 1
            self.phase = "done"
            self.last_result = f"{repo}: {findings} findings in {elapsed} ({status})"
            if self.tasks_total:
                self.completed = self.tasks_total
            changed = True
        return changed


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--shard", default="S?", help="shard label for the footer")
    parser.add_argument(
        "--force", action="store_true", help="render even when stdout is not a TTY"
    )
    args = parser.parse_args()

    if not sys.stdout.isatty() and not args.force:
        for raw in sys.stdin:
            sys.stdout.write(raw)
            sys.stdout.flush()
        return 0

    try:
        from rich.console import Console, Group
        from rich.live import Live
        from rich.progress import (
            BarColumn,
            Progress,
            TaskProgressColumn,
            TextColumn,
        )
        from rich.text import Text
    except ImportError:
        for raw in sys.stdin:
            sys.stdout.write(raw)
            sys.stdout.flush()
        return 0

    console = Console(force_terminal=True)
    state = ShardState(args.shard)
    progress = Progress(
        TextColumn("[bold cyan]{task.fields[shard]}"),
        TextColumn("[bold]{task.fields[repo]}"),
        TextColumn("[dim]{task.fields[pos]}"),
        BarColumn(bar_width=28),
        TaskProgressColumn(),
        TextColumn("[green]{task.fields[detail]}"),
        console=console,
        transient=False,
    )
    task_id = progress.add_task(
        "scan", total=None, shard=args.shard, repo="-", pos="", detail="waiting…"
    )
    status_line = Text("", style="dim")

    def refresh() -> None:
        pos = (
            f"[{state.idx}/{state.total_repos}]"
            if state.total_repos
            else (f"[{state.done_repos} done]" if state.done_repos else "")
        )
        detail = (
            f"{state.phase} · sg {state.semgrep} · dfa {state.dfa} · "
            f"ssa {state.ssa} · {state.elapsed_s}s"
        )
        progress.update(
            task_id,
            completed=state.completed,
            total=state.tasks_total or None,
            shard=args.shard,
            repo=state.repo,
            pos=pos,
            detail=detail,
        )
        status_line.plain = state.last_result

    with Live(
        Group(progress, status_line),
        console=console,
        refresh_per_second=4,
        vertical_overflow="visible",
        transient=True,
    ) as live:
        for raw in sys.stdin:
            line = _clean(raw)
            live.console.print(line, markup=False, highlight=False, soft_wrap=True)
            if state.feed(line):
                refresh()
    return 0


if __name__ == "__main__":
    sys.exit(main())
