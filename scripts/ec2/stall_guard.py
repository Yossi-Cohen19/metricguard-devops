#!/usr/bin/env python3
"""Bound shard steps and scan groups without changing scanner output.

Embedded before clone. CPU proves liveness; hard bounds also stop busy loops.
Coverage requires the OSS wrapper's validated SCAN_RESULT status=OK receipt.
"""

from __future__ import annotations

import argparse
import fcntl
import json
import os
import re
import runpy
import shutil
import signal
import subprocess
import sys
import tempfile
import time
from pathlib import Path
from typing import Any


def state_dir() -> Path:
    return Path(os.environ["MG_GUARD_DIR"])


def write_json(path: Path, value: dict[str, Any]) -> None:
    with tempfile.NamedTemporaryFile(mode="w", dir=path.parent, delete=False) as stream:
        # Preserve the original shared-reader mode across atomic replacement;
        # root and ec2-user both consume these non-secret guard sidecars.
        os.fchmod(stream.fileno(), 0o644)
        stream.write(json.dumps(value, sort_keys=True) + "\n")
        stream.flush()
        os.fsync(stream.fileno())
    os.replace(stream.name, path)


def attempt_identity(value: Any) -> dict[str, Any] | None:
    if (
        isinstance(value, dict)
        and isinstance(value.get("repo"), str)
        and value["repo"]
        and all(type(value.get(key)) is int and value[key] > 0 for key in ("attempt", "sequence"))
    ):
        return {key: value[key] for key in ("repo", "attempt", "sequence")}
    return None


def current_identity() -> dict[str, Any]:
    pointer_path = state_dir() / "current_scan_log.json"
    try:
        encoded = pointer_path.read_text()
    except FileNotFoundError:
        encoded = None
    except OSError as exc:
        print(f"Shard attempt pointer unavailable: {exc}", file=sys.stderr)
        raise ValueError("retry unavailable shard attempt pointer") from exc
    if encoded is not None:
        try:
            pointer = json.loads(encoded)
            identity = attempt_identity(pointer.get("attempt_identity"))
            if identity is not None and identity["repo"] == pointer.get("repo"):
                return identity
        except (ValueError, TypeError, AttributeError) as exc:
            print(f"Shard attempt pointer invalid: {exc}", file=sys.stderr)
            raise ValueError("retry invalid shard attempt pointer") from exc
        raise ValueError("retry unbound shard attempt pointer")
    root = state_dir()
    root.mkdir(parents=True, exist_ok=True)
    with (root / "bootstrap-identity.lock").open("a") as lock:
        fcntl.flock(lock, fcntl.LOCK_EX)
        path = root / "bootstrap-identity.json"
        if path.exists():
            identity = attempt_identity(json.loads(path.read_text()))
            if identity is None:
                raise ValueError("invalid bootstrap attempt identity")
            return identity
        identity = {
            "repo": "__bootstrap__",
            "attempt": 1,
            "sequence": int(os.environ.get("MG_SCAN_SEQUENCE_BASE", "1")),
        }
        if identity["sequence"] < 1:
            raise ValueError("invalid bootstrap sequence base")
        write_json(path, identity)
        return identity


def final_log_receipt(identity: dict[str, Any]) -> dict[str, Any]:
    """Bind terminal coverage to one stable attempt-owned log snapshot."""
    if identity["repo"] == "__bootstrap__":
        return {"status": "not_started"}
    try:
        helper = Path(__file__).with_name("live_scan_uploader.py")
        if not helper.is_file():
            helper = Path("/opt/MetricGuard/scripts/ec2/live_scan_uploader.py")
        # Bootstrap embeds this guard before clone. Log hashing is needed only
        # after clone, and stays in the shipped uploader to bound user-data size.
        return runpy.run_path(str(helper))["final_log_receipt"](state_dir(), identity)
    except (OSError, ValueError, KeyError, TypeError, AttributeError, ImportError) as exc:
        # A missing/torn log is evidence unavailability, never zero bytes.
        return {"status": "unavailable", "reason": str(exc)}


def stamp_marker(source: Path, destination: Path) -> None:
    message = source.read_text()
    identity = None
    try:
        previous = json.loads(message)
    except ValueError:
        # Legacy message bodies are wrapped once, preserving their exact text.
        previous = None
    if isinstance(previous, dict) and (
        "attempt_identity" in previous
        or previous.get("schema_version") == "metricguard.shard_terminal.v1"
    ):
        identity = attempt_identity(previous.get("attempt_identity"))
        if identity is None or not isinstance(previous.get("message"), str):
            raise ValueError("invalid versioned terminal marker")
        message = previous["message"]
    bound = identity or current_identity()
    receipt = previous.get("final_log") if identity is not None else final_log_receipt(bound)
    write_json(
        destination,
        {
            "schema_version": "metricguard.shard_terminal.v1",
            "attempt_identity": bound,
            "message": message,
            "final_log": receipt,
        },
    )


def load_manifest() -> dict[str, Any]:
    value = json.loads((state_dir() / "repo_status.json").read_text())
    if not isinstance(value, dict):
        raise ValueError("invalid repository manifest")
    return value


def update_repo(repo: str, **updates: Any) -> None:
    manifest = load_manifest()
    matches = [row for row in manifest["repos"] if row["name"] == repo]
    if len(matches) != 1:
        raise ValueError(f"repo outside shard inventory: {repo}")
    matches[0].update(updates)
    write_json(state_dir() / "repo_status.json", manifest)


def heartbeat(
    state: str, repo: str, phase: str, elapsed: float, age: float, cpu_available: bool | None = None,
    stacks: str = "",
) -> None:
    manifest = load_manifest()
    if phase == "shard-wrapper" and state == "STARTED":
        previous = json.loads((state_dir() / "heartbeat.json").read_text())
        if previous.get("repo") and time.time() - previous["updated_at"] < 25:
            return  # the per-repo guard owns heartbeat while the scanner runs
    bound = None
    if repo and os.environ.get("MG_SCAN_ARTIFACT_ID"):
        bound = attempt_identity(json.loads(os.environ["MG_SCAN_ARTIFACT_ID"]))
        if bound is None or bound["repo"] != repo:
            raise ValueError("heartbeat attempt identity does not match repository")
    elif not repo:
        bound = current_identity()
    write_json(
        state_dir() / "heartbeat.json",
        {
            **{key: manifest[key] for key in ("engine", "round", "shard", "attempt")},
            "schema_version": "metricguard.shard_heartbeat.v1",
            "state": state,
            "repo": bound["repo"] if bound is not None else repo,
            "phase": phase,
            "elapsed_seconds": round(elapsed, 3),
            "last_progress_age_seconds": round(age, 3),
            "updated_at": time.time(),
            "cpu_observation_available": cpu_available,
            "stacks": stacks,
            **({"attempt_identity": bound} if bound is not None else {}),
        },
    )


def initialize(urls: list[str], collisions: str) -> None:
    root = state_dir()
    root.mkdir(parents=True, exist_ok=True)
    rows = []
    for url in urls:
        name = url.rsplit("/", 1)[-1].removesuffix(".git")
        if name in collisions.split():
            name = url.rstrip("/").split("/")[-2] + "-" + name
        rows.append({"url": url, "name": name, "status": "NOT_REACHED", "scanned": False})
    if len({row["name"] for row in rows}) != len(rows):
        raise ValueError("ambiguous shard names")
    write_json(
        root / "repo_status.json",
        {
            "schema_version": "metricguard.repo_status.v1",
            "engine": os.environ["MG_SCAN_REQUESTED_ENGINE"],
            "round": os.environ["MG_SCAN_ROUND"],
            "shard": os.environ["MG_SCAN_SHARD_ID"],
            "attempt": os.environ["MG_SCAN_ATTEMPT_ID"],
            "repos": rows,
        },
    )
    (root / "repos.txt").write_text("".join(url + "\n" for url in urls))
    seconds = float(os.environ.get("MG_INSTANCE_MAX_MINUTES", "600")) * 60
    (root / "deadline").write_text(str(time.time() + seconds - 120))
    heartbeat("STARTED", "", "boot", 0, 0)


def process_tree(root: int) -> dict[int, tuple[int, int, float]]:
    # ps time is cumulative user+system CPU; no argv, environment or comm.
    result = subprocess.run(
        ["ps", "-axo", "pid=,ppid=,pgid=,time="],
        capture_output=True,
        text=True,
        timeout=5,
        check=True,
    )
    rows = {}
    for line in result.stdout.splitlines():
        pid, parent, group, clock = line.split()
        days, _, clock = clock.rpartition("-")
        fields = list(map(float, clock.split(":")))
        cpu = sum(value * 60**index for index, value in enumerate(reversed(fields)))
        rows[int(pid)] = (int(parent), int(group), cpu + float(days or 0) * 86400)
    selected = {root}
    while True:
        more = selected | {pid for pid, row in rows.items() if row[0] in selected}
        if more == selected:
            return {pid: rows[pid] for pid in selected if pid in rows}
        selected = more


def group_signal(group: int, sig: int) -> None:
    try:
        os.killpg(group, sig)
    except ProcessLookupError:
        return


class StackSampler:
    # Signal only our registered child; serialize dumps before termination.
    def __init__(self, pid: int, repo: str) -> None:
        self.pid, self.repo = pid, repo
        self.samples = 0
        self.last = float("-inf")
        self.utc = "never"
        self.next_sample = 0.0

    def overdue_tick(self, elapsed: float, estimate: float) -> bool:
        # Reserve the twelfth sample for termination, even on a very long run.
        if elapsed < max(2 * estimate, 1800, self.next_sample) or self.samples >= 11:
            return False
        if self.sample(time.monotonic()):
            self.next_sample = elapsed + 600
            return True
        return False

    def sample(self, now: float, *, killing: bool = False) -> bool:
        if self.samples >= 12 or not (state_dir() / f"stack-ready-{self.pid}").exists():
            return False
        if now - self.last < 0.5:
            if not killing:
                return False
            time.sleep(0.5 - (now - self.last))
        path = state_dir() / f"{self.repo}.python-stacks.txt"
        before = path.stat().st_size if path.exists() else 0
        try:
            os.kill(self.pid, signal.SIGUSR1)
        except ProcessLookupError:
            return False
        self.last = time.monotonic()
        self.samples += 1
        self.utc = time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime())
        # A kill must wait for the handler's write, rather than racing TERM.
        end = self.last + (2 if killing else 0.5)
        size = before
        while time.monotonic() < end:
            time.sleep(min(0.05, max(0, end - time.monotonic())))
            current = path.stat().st_size if path.exists() else 0
            if current > before and current == size:
                break
            size = current
        return True

    def line(self) -> str:
        return f"STACKS repo={self.repo} samples={self.samples} last={self.utc}"


def stop_tree(
    child: subprocess.Popen[bytes],
    known: dict[int, tuple[int, int, float]],
    grace: float,
    evidence: Path,
    gentle: bool = True,
    sampler: StackSampler | None = None,
) -> None:
    # Signal only the handler registered by our python-entry bootstrap. Never
    # guess which signal an arbitrary child supports (SIGQUIT kills Python).
    evidence.write_text(
        json.dumps(
            {"pid": child.pid, "processes": known, "captured_at": time.time()}, sort_keys=True
        )
        + "\n"
    )
    ready = state_dir() / f"stack-ready-{child.pid}"
    if ready.exists():
        (sampler or StackSampler(child.pid, evidence.name.removesuffix(".stacks.json"))).sample(
            time.monotonic(), killing=True
        )
    else:
        # Boot programs have no Python handler. Capture available kernel stacks
        # without invoking a debugger or inspecting command lines.
        with evidence.open("a") as stream:
            for pid in known:
                try:
                    stack = Path(f"/proc/{pid}/stack").read_text()
                except OSError as error:
                    stack = f"unavailable: {error.__class__.__name__}"
                stream.write(f"pid={pid} kernel_stack={stack}\n")
    groups = {child.pid} | {row[1] for row in known.values()}
    groups.discard(os.getpgrp())
    if not gentle:
        # The shard wrapper gets SIGKILL only, sent to its observed process
        # groups. A TERM would run the OSS wrapper's own INT/TERM trap instead:
        # it stops only the wrapper's process tree (never by pattern), but may
        # first wait out its stop grace and its scan launcher's escalation.
        for group in groups:
            group_signal(group, signal.SIGKILL)
        child.wait()
        return
    for group in groups:
        group_signal(group, signal.SIGTERM)
    end = time.monotonic() + grace
    while child.poll() is None and time.monotonic() < end:
        time.sleep(min(0.1, grace))
    for group in groups:
        group_signal(group, signal.SIGKILL)
    child.wait()


def run_step(
    phase: str, repo: str, log: Path, idle: float, maximum: float, command: list[str]
) -> int:
    if idle <= 0 or maximum <= 0:
        raise ValueError("guard windows must be positive")
    start = last = time.monotonic()
    deadline = float((state_dir() / "deadline").read_text())
    if time.time() >= deadline:
        heartbeat("FAILED", repo, "instance_deadline", 0, 0)
        return 124
    if repo:
        update_repo(repo, status="RUNNING", scanned=False, phase=phase)
    heartbeat("STARTED", repo, phase, 0, 0)
    estimate = next(
        (row.get("estimate_seconds") or 0 for row in load_manifest()["repos"] if row["name"] == repo),
        0,
    )
    child = subprocess.Popen(command, start_new_session=True)
    sampler = StackSampler(child.pid, repo)
    totals: dict[int, float] = {}
    known: dict[int, tuple[int, int, float]] = {}
    previous_cpu = 0.0
    previous_size = 0
    cursor = 0
    current_phase = phase
    stopped = ""
    interrupted = False

    def request_stop(_sig: int, _frame: Any) -> None:
        nonlocal interrupted
        interrupted = True

    old_term = signal.signal(signal.SIGTERM, request_stop)
    old_int = signal.signal(signal.SIGINT, request_stop)
    poll = float(os.environ.get("MG_GUARD_POLL_SECONDS", "10"))
    grace = float(os.environ.get("MG_GUARD_KILL_GRACE_SECONDS", "30"))
    try:
        while child.poll() is None:
            now = time.monotonic()
            try:
                tree = process_tree(child.pid)
                known.update(tree)
                for pid, row in tree.items():
                    totals[pid] = max(totals.get(pid, 0), row[2])
                cpu = sum(totals.values())
                cpu_available = child.pid in tree
            except (subprocess.SubprocessError, ValueError, OSError):
                cpu = previous_cpu  # unavailable CPU never fabricates progress
                cpu_available = False
            size = log.stat().st_size if log.exists() else 0
            if size > previous_size or cpu > previous_cpu:
                last = now
            if size < cursor:
                cursor = 0
            if size > cursor:
                with log.open("rb") as stream:
                    stream.seek(max(cursor, size - 65536))
                    text = stream.read(65536).decode(errors="replace")
                phases = re.findall(
                    r"^SCAN_PHASE(?:_PROGRESS)?(?: timestamp=[0-9TZ:.+\-]+)? "
                    r"phase=(?:'([A-Za-z0-9 _.-]{1,80})'|([A-Za-z0-9_.-]{1,80}))",
                    text,
                    re.M,
                )
                if phases and phase != "shard-wrapper":
                    current_phase = phases[-1][0] or phases[-1][1]
                cursor = size
            previous_cpu, previous_size = cpu, size
            elapsed, age = now - start, now - last
            if interrupted:
                stopped = "INTERRUPTED"
            elif time.time() >= deadline:
                stopped = "INSTANCE_DEADLINE"
            elif elapsed >= maximum:
                stopped = "TIMED_OUT"
            elif age >= idle and cpu_available:
                stopped = "STALLED"
            if repo and not stopped:
                sampler.overdue_tick(elapsed, estimate)
            heartbeat(stopped or "STARTED", repo, current_phase, elapsed, age, cpu_available,
                      sampler.line() if repo else "")
            if stopped:
                evidence = state_dir() / f"{repo or phase}.stacks.json"
                stop_tree(child, known, grace, evidence, phase != "shard-wrapper", sampler)
                heartbeat(stopped, repo, current_phase, elapsed, age, cpu_available,
                          sampler.line() if repo else "")
                if repo:
                    update_repo(
                        repo,
                        status=stopped,
                        scanned=False,
                        evidence=str(evidence),
                        elapsed_seconds=round(elapsed, 3),
                        exit_code=124,
                    )
                return 124
            time.sleep(
                min(poll, maximum - elapsed, max(0.01, idle - age) if cpu_available else poll)
            )
        rc = child.wait()
        # Reap remaining group members even when the leader exited early.
        for group in {child.pid} | {row[1] for row in known.values()}:
            if group != os.getpgrp():
                group_signal(group, signal.SIGKILL)
        if repo:
            update_repo(
                repo,
                status="EXITED" if rc in (0, 1, 4) else "FAILED",
                scanned=False,
                exit_code=rc,
                elapsed_seconds=round(time.monotonic() - start, 3),
            )
        heartbeat(
            "STARTED" if rc == 0 or (repo and rc in (1, 4)) else "FAILED",
            repo,
            current_phase,
            time.monotonic() - start,
            time.monotonic() - last,
            stacks=sampler.line() if repo else "",
        )
        return rc if rc >= 0 else 128 - rc
    finally:
        signal.signal(signal.SIGTERM, old_term)
        signal.signal(signal.SIGINT, old_int)
        if child.poll() is None:
            stop_tree(
                child,
                known,
                grace,
                state_dir() / "guard_error.stacks.json",
                phase != "shard-wrapper",
                sampler,
            )


def finalize(wrapper_log: Path, state: str) -> None:
    manifest = load_manifest()
    previous = json.loads((state_dir() / "heartbeat.json").read_text())
    if previous["state"] not in ("STARTED", "DONE"):
        manifest["step_failure"] = previous
    text = wrapper_log.read_text(errors="replace") if wrapper_log.exists() else ""
    successes = set(re.findall(r"^SCAN_RESULT repo=(\S+).*? status=OK\b", text, re.M))
    for row in manifest["repos"]:
        if row["status"] == "EXITED" and row["name"] in successes:
            row.update(status="SCANNED", scanned=True)
        elif row["status"] in ("RUNNING", "EXITED"):
            row.update(status="FAILED" if state == "STARTED" else state, scanned=False)
    manifest["not_scanned"] = [row["url"] for row in manifest["repos"] if not row["scanned"]]
    write_json(state_dir() / "repo_status.json", manifest)
    heartbeat(state, "", "finalize", 0, 0)
    if state == "DONE" and manifest["not_scanned"]:
        raise ValueError("DONE requires an earned scan receipt for every repository")


def timeout_shim(arguments: list[str]) -> int:
    # Intercept exactly the OSS wrapper's scanner invocation. Toolchain uses
    # of timeout retain the system command's semantics.
    args = list(arguments)
    while args and args[0].startswith("--"):
        args.pop(0)
    if len(args) < 3 or args[1:3] != ["metricguard", "scan"]:
        return subprocess.run(["/usr/bin/timeout", *arguments], check=False).returncode
    maximum = float(args.pop(0))
    repo = Path(args[2]).name
    output = Path(args[args.index("--output") + 1])
    log = output.with_suffix(".scan_log")
    script = shutil.which("metricguard")
    if script and "python" in Path(script).open().readline():
        args = [sys.executable, __file__, "python-entry", repo, script, *args[1:]]
    return run_step(
        "scan", repo, log, float(os.environ.get("MG_REPO_IDLE_SECONDS", "600")), maximum, args
    )


def main() -> int:
    if len(sys.argv) > 1 and sys.argv[1] == "probe":
        try:
            available = os.getpid() in process_tree(os.getpid())
        except (subprocess.SubprocessError, ValueError, OSError):
            available = False
        if not available:
            heartbeat("FAILED", "", "cpu_observation_unavailable", 0, 0, False)
            print("CPU observation unavailable; refusing to start shard", file=sys.stderr)
        return 0 if available else 2
    if len(sys.argv) > 1 and sys.argv[1] == "python-entry":
        import faulthandler
        import runpy

        repo, script = sys.argv[2:4]
        with (state_dir() / f"{repo}.python-stacks.txt").open("a") as stream:
            faulthandler.register(signal.SIGUSR1, file=stream, all_threads=True)
            (state_dir() / f"stack-ready-{os.getpid()}").touch()
            sys.argv = [script, *sys.argv[4:]]
            sys.path[0] = str(Path(script).parent)
            runpy.run_path(script, run_name="__main__")
        return 0
    if len(sys.argv) > 1 and sys.argv[1] == "timeout":
        return timeout_shim(sys.argv[2:])
    parser = argparse.ArgumentParser(description=__doc__)
    sub = parser.add_subparsers(dest="action", required=True)
    init = sub.add_parser("init")
    init.add_argument("--collisions", default="")
    init.add_argument("urls", nargs="+")
    run = sub.add_parser("run")
    run.add_argument("--phase", required=True)
    run.add_argument("--repo", default="")
    run.add_argument("--log", type=Path, required=True)
    run.add_argument("--idle", type=float, required=True)
    run.add_argument("--maximum", type=float, required=True)
    run.add_argument("command", nargs=argparse.REMAINDER)
    end = sub.add_parser("finalize")
    end.add_argument("log", type=Path)
    end.add_argument("state")
    marker = sub.add_parser("stamp-marker")
    marker.add_argument("source", type=Path)
    marker.add_argument("destination", type=Path)
    args = parser.parse_args()
    if args.action == "init":
        initialize(args.urls, args.collisions)
        return 0
    if args.action == "finalize":
        finalize(args.log, args.state)
        return 0
    if args.action == "stamp-marker":
        stamp_marker(args.source, args.destination)
        return 0
    command = args.command
    if command and command[0] == "--":
        command = command[1:]
    return run_step(args.phase, args.repo, args.log, args.idle, args.maximum, command)


if __name__ == "__main__":
    sys.exit(main())
