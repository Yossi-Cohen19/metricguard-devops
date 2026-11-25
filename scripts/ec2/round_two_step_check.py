#!/usr/bin/env python3
"""Local checks for the two-step round (round 1058): step 1, between the
steps, step 2, and after a step.

No AWS call, no network, no git fetch, and nothing written in the checkout:
the checker reads the checkout it lives in (its own launcher, generator and
policy), runs the weight generator into a scratch folder under --out, and
runs the launcher only as a split preview (MG_PRINT_SPLIT, which exits before
any AWS call). It never starts the launcher on a checkout that failed its
checks, and the launcher it does start gets no AWS_* variable, no BASH_ENV,
ENV or exported function, AWS configuration at /dev/null, and a refusing
stand-in aws (written under --out) first on its PATH: a call to it fails the
preview. The step's render and launch commands are printed as text, marked
NOT RUN, and only when every check of the step passed.

  step1    before step 1: the checkout is at --commit, clean, and the commit is
           on origin/main as of the local refs, with origin the repository the
           instances clone; the inputs reproduce the checkout's table byte for
           byte (review condition L1); the step-1 list (exact corpus URLs, at
           most the policy's cap); the launcher's MG_REPOS_FILE preview puts one
           repository on each shard in file order with no null estimate; the
           limits are the plan's; every step-1 repository planned over the plan
           limit is accepted with --accept-over-limit REPO REASON (recorded).
  between  after step 1, before step 2's table: every step-1 shard holds one
           terminal marker of its own launch and its own status, on spot, on
           the stated commit (L2; a failing shard is named with what the
           launcher's MG_ONLY_SHARDS recovery would need, and a stale sync is
           recognised); the inputs are unchanged since step 1; the
           regeneration with the step-1 folder; the items of L3; every
           repository the step-2 plan holds over the plan limit, whatever time
           put it there, is accepted with --accept-over-limit (recorded).
  step2    before step 2: the checkout is the commit R holding the regenerated
           table, its only difference from --commit is the table and its
           header comments, the step-1 folder is as between read it, and the
           launcher's full preview equals the regenerated plan's step-2 shards
           exactly; the limit comes from the plan; the accepted repositories
           are printed above the launch command (L4).
  after    after a step's round is synced: every shard's terminal kind, spot in
           every launch record, the recorded commit scanned, the _DONE count
           against the shard count, the repositories that did not complete.

Exit 0 only when every check of the step passes; exit 2 with one line per
failed check on stderr otherwise. --json writes the report; a copy is always
kept under --out. The state file --out/round_two_step_state.json holds the
round ids, the commit, the inputs, the table SHA-256s and the acceptances,
with a digest of itself, so a new shell cannot silently use other values: a
value given again must equal it, and a rerun of step1 drops the later steps'
sections.
"""

from __future__ import annotations

import argparse
import hashlib
import importlib
import json
import os
import re
import shlex
import shutil
import subprocess
import sys
import time
from pathlib import Path

# The standard-library imports above load on any Python 3; the checkout's own
# generator below needs the project's minimum, so the refusal comes first.
MINIMUM_PYTHON = (3, 11)  # pyproject.toml requires-python
if tuple(sys.version_info[:2]) < MINIMUM_PYTHON:
    sys.stderr.write(
        "round_two_step_check.py needs Python {}.{} or newer (the project's minimum); this is Python {} at {}. "
        "Run it with the project's venv interpreter, e.g. /Users/yossi/MetricGuard/.venv/bin/python.\n".format(
            *MINIMUM_PYTHON, ".".join(str(part) for part in sys.version_info[:3]), sys.executable))
    raise SystemExit(2)

ROOT = Path(__file__).resolve().parents[2]
LAUNCHER = ROOT / "scripts/ec2/open_ec2_active_findings_scan.sh"
GENERATOR = ROOT / "scripts/ec2/generate_active_findings_weights.py"
POLICY = ROOT / "scripts/ec2/measured_weights_policy.json"
CHECKER = Path(__file__).resolve()
LAUNCHER_PATH = "scripts/ec2/open_ec2_active_findings_scan.sh"
sys.dont_write_bytecode = True  # nothing written in the checkout it reads
sys.path.insert(0, str(ROOT / "scripts/ec2"))
gen = importlib.import_module("generate_active_findings_weights")  # this checkout's own generator

STATE_SCHEMA = "metricguard.round_two_step_state.v2"
REPORT_SCHEMA = "metricguard.round_two_step_check.v2"
# --out holds the state and the step-1 list for days: never a folder the
# system cleans (macOS removes /tmp files untouched for three days). These are
# refused, never written to (built from parts: the literal reads as a temp-file
# use to the linter's S108).
TEMPORARY_ROOTS = (Path("/") / "tmp", Path("/") / "private" / "tmp")
# The launcher's round-name rule (open_ec2_active_findings_scan.sh) and the
# length its user-data budget is sized for ("40-character rounds").
ROUND_ID = re.compile(r"[A-Za-z0-9][A-Za-z0-9._-]*")
ROUND_ID_MAX = 40
SHA = re.compile(r"[0-9a-f]{40}")
# Every launcher knob the two steps leave at its default (the reviewed
# template's UNSET list), and the step variables the checker sets itself: a
# stray value in the operator's shell must not change a preview or a launch.
UNSET = (
    "MG_ONDEMAND_MIN_EST_MINUTES", "MG_ONLY_SHARDS", "MG_ALLOW_UNDERSIZED_LIMITS", "MG_UNSIZED_REPO_SECONDS",
    "MG_SOURCE_NAMESPACE_MEMO", "MG_SCAN_SUBNET_ID", "MG_REPO_PINS_FILE", "MG_ENGINE_BUNDLE_S3_URI",
    "MG_ENGINE_BUNDLE_SHA256", "MG_INTEGRATION_WAIVER", "MG_INSTANCE_TYPE", "MG_WORKERS", "MG_V8_DEMOTION_LOGIC",
    "MG_SCAN_PHASE_TIMING", "MG_TS_SSA_PROJECT_PARALLEL", "MG_TS_SSA_MAX_OLD_SPACE_MB", "MG_SCAN_ROUND",
    "MG_SCAN_ATTEMPT_ID", "MG_PRINT_SPLIT", "MG_PRINT_SPLIT_JSON", "MG_VALIDATE_USER_DATA_ONLY",
    "MG_USER_DATA_REPORT", "MG_USER_DATA_DIR", "MG_LAUNCH_LOG", "MG_BOOT_IDLE_SECONDS", "MG_BOOT_MAX_SECONDS",
    "MG_BUILD_IDLE_SECONDS", "MG_BUILD_MAX_SECONDS", "MG_CLONE_IDLE_SECONDS", "MG_CLONE_MAX_SECONDS",
    "MG_REPO_IDLE_SECONDS", "MG_EC2_PROCESS_HEARTBEAT", "MG_EC2_UPLOAD", "MG_M2_S3_CACHE",
    "MG_CS_AUTO_RESTORE_DEPS", "MG_JAVA_AUTO_RESOLVE_DEPS", "MG_SEMGREP_EXPERIMENTAL", "MG_SEMGREP_FILE_BUDGET_S",
    "MG_GO_CLOSED_SET_INDEX", "MG_GO_TRACE_PARALLEL", "MG_COFIRE_TIE_DEBUG", "MG_REPOS_FILE", "MG_NUM_SHARDS",
    "MG_SCAN_BRANCH", "MG_SCAN_TIMEOUT", "MG_INSTANCE_MAX_MINUTES", "MG_SCAN_SUBNET_SPREAD",
)
NUMERIC_ROW = re.compile(r"\s*[0-9]+(?: [0-9]+)*\s*")
COMMENT_LINE = re.compile(r"\s*#.*")
HEREDOC = re.compile(r"(?<!<)<<(-?)\s*(['\"]?)([A-Za-z_][A-Za-z0-9_]*)\2")
NO_MARKER_NOTE = ("a shard that ends with no terminal marker (a boot failure, a spot notice before the monitor "
                  "started) cannot be recovered with MG_ONLY_SHARDS: it needs the owner's decision, recorded in the "
                  "monitor, before the next check can pass")


def sha256(data: bytes) -> str:
    return hashlib.sha256(data).hexdigest()


def file_sha(path: Path) -> str:
    return sha256(path.read_bytes())


def now() -> str:
    return time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime())


class Checks:
    """Ordered checks: pass, fail or skip (not run because an earlier check failed)."""

    def __init__(self) -> None:
        self.items: list[dict] = []

    def add(self, check: str, ok: bool, detail: str, reads: str = "") -> bool:
        self.items.append({"check": check, "result": "pass" if ok else "fail", "detail": detail, "reads": reads})
        return ok

    def skip(self, check: str, detail: str, reads: str = "") -> None:
        self.items.append({"check": check, "result": "skip", "detail": detail, "reads": reads})

    def passed(self, *names: str) -> bool:
        results = {item["check"]: item["result"] for item in self.items}
        return all(results.get(name) == "pass" for name in names)

    @property
    def ok(self) -> bool:
        return all(item["result"] == "pass" for item in self.items)

    def failed(self) -> list[dict]:
        return [item for item in self.items if item["result"] == "fail"]


def git(*args: str) -> subprocess.CompletedProcess:
    # GIT_OPTIONAL_LOCKS=0: `git status` does not refresh the index (read-only).
    return subprocess.run(["git", "-C", str(ROOT), *args], capture_output=True, text=True, timeout=120,
                          check=False, env={**os.environ, "GIT_OPTIONAL_LOCKS": "0"})


# ── the launcher's child: neutralized, with a refusing stand-in aws ─────────

def stub_dir(out: Path) -> Path:
    return out / "stub"


def write_stub(out: Path) -> Path:
    """A refusing aws, first on the child's PATH: it records its arguments and
    the AWS_* names it saw, and exits 97. Returns its log."""
    folder = stub_dir(out)
    folder.mkdir(parents=True, exist_ok=True)
    log = folder / "aws_calls.log"
    script = folder / "aws"
    script.write_text(
        "#!/bin/sh\n# Written by round_two_step_check.py: the launcher's preview must never call aws.\n"
        "printf '%s\\targs=%s\\taws_env=%s\\n' \"$(date -u +%Y%m%dT%H%M%SZ)\" \"$*\" "
        "\"$(env | sed -n 's/^\\(AWS_[A-Za-z0-9_]*\\)=.*/\\1/p' | sort | tr '\\n' ',')\" "
        f">> {shlex.quote(str(log))}\nexit 97\n")
    script.chmod(0o755)
    return log


def stub_calls(out: Path) -> list[str]:
    log = stub_dir(out) / "aws_calls.log"
    return log.read_text().splitlines() if log.is_file() else []


def child_env(out: Path, values: dict[str, str]) -> dict[str, str]:
    """The caller's environment without any launcher knob, AWS_* variable,
    BASH_ENV, ENV or exported bash function; AWS configuration at /dev/null,
    instance metadata disabled, the stand-in aws first on PATH."""
    drop = set(UNSET) | {"BASH_ENV", "ENV"}
    env = {k: v for k, v in os.environ.items() if k not in drop and not k.startswith(("AWS_", "BASH_FUNC_"))}
    env.update({"AWS_CONFIG_FILE": "/dev/null", "AWS_SHARED_CREDENTIALS_FILE": "/dev/null",
                "AWS_EC2_METADATA_DISABLED": "true", "PYTHONDONTWRITEBYTECODE": "1",
                "PATH": f"{stub_dir(out)}{os.pathsep}{os.environ.get('PATH', '')}", **values})
    return env


def command_text(values: dict[str, str], round_id: str, note: str, launch_log: Path | None = None) -> str:
    """A complete, paste-safe launcher command: into the checkout, every
    launcher variable unset but the step's own, the step's values set. With a
    launch log, the Mac is kept awake and the output kept outside /tmp."""
    unset = " ".join(f"-u {name}" for name in UNSET if name not in values)
    assigned = " ".join(f"{k}={shlex.quote(v)}" for k, v in values.items())
    awake = "caffeinate -i " if launch_log else ""
    tee = f" 2>&1 | tee -a {shlex.quote(str(launch_log))}" if launch_log else ""
    return (f"cd {shlex.quote(str(ROOT))} && {awake}env {unset} {assigned} "
            f"bash {shlex.quote(str(LAUNCHER))} {shlex.quote(round_id)}{tee}   # NOT RUN: {note}")


def launch_block(values: dict[str, str], round_id: str, work: Path, step: str) -> list[str]:
    """The step's commands, in the order to run them, all NOT RUN."""
    log = work / f"launch-{round_id}.log"
    return [
        "aws sts get-caller-identity   # NOT RUN: first, in the launching shell, read-only: the account the launch "
        "will use (the commands below unset launcher variables, not AWS_* ones)",
        command_text({**values, "MG_VALIDATE_USER_DATA_ONLY": "1", "MG_USER_DATA_REPORT": str(work / "user_data.tsv")},
                     round_id, "render, no AWS; read its report" + (
                         "; the 15,000-byte user-data budget applies" if step == "2" else "")),
        f"tmux new-session -s {shlex.quote(round_id)}   # NOT RUN: a session that survives the terminal; run the "
        "launch inside it",
        command_text(values, round_id, f"step {step}, the launch: only on the owner's word, inside that session; "
                     "the Mac kept awake, the log outside /tmp", launch_log=log),
    ]


# ── state ────────────────────────────────────────────────────────────────────

def state_path(out: Path) -> Path:
    return out / "round_two_step_state.json"


def state_digest(state: dict) -> str:
    body = {k: v for k, v in state.items() if k != "state_sha256"}
    return sha256(json.dumps(body, sort_keys=True, separators=(",", ":")).encode())


def load_state(out: Path) -> tuple[dict | None, str]:
    """The state and, when it cannot be trusted, why."""
    path = state_path(out)
    if not path.is_file():
        return None, ""
    try:
        state = json.loads(path.read_text())
    except ValueError as exc:
        return None, f"the state file is not JSON: {exc}"
    if state.get("schema_version") != STATE_SCHEMA or state.get("state_sha256") != state_digest(state):
        return None, ("the state file's own digest or schema does not match: it was edited by hand, damaged or "
                      "written by another version; start a new --out folder")
    return state, ""


def save_state(out: Path, state: dict) -> None:
    state = {**state, "state_sha256": state_digest(state)}
    path = state_path(out)
    tmp = path.with_suffix(".tmp")
    tmp.write_text(json.dumps(state, indent=2, sort_keys=True) + "\n")
    tmp.replace(path)


def same_values(checks: Checks, state: dict | None, problem: str, out: Path, given: dict[str, object],
                need: tuple[str, ...]) -> bool:
    """The state file decides; a value given again must equal it."""
    if problem:
        return checks.add("state", False, problem, "the state file")
    if state is None:
        return checks.add("state", False, "no state file under --out: run step1 with this --out first",
                          "the state file")
    missing = [section for section in need if section not in state]
    # The checkout is a value too: the checker runs from the one it checks.
    differ = [f"{key} {value!r} (state: {state.get(key)!r})" for key, value in {**given, "checkout": str(ROOT)}.items()
              if value is not None and state.get(key) != value]
    if missing or differ:
        return checks.add("state", False, "; ".join(
            [*(f"the state has no {s} section: run {s} first" for s in missing),
             *(f"{d} differs from the state file; a new value needs a new --out folder" for d in differ)]),
            "the state file")
    return checks.add("state", True, f"round {state['round1']}, commit {state['commit']}, subnet spread "
                      f"{state['subnet_spread']} (from {state_path(out)})", "the state file")


# ── shared checks ────────────────────────────────────────────────────────────

def check_out_location(checks: Checks, out: Path) -> bool:
    raw, resolved = out.absolute(), out.resolve()
    temporary = [str(root) for root in TEMPORARY_ROOTS
                 if any(path == root or root in path.parents for path in (raw, resolved))]
    return checks.add("out_location", not temporary,
                      f"--out {raw} is under {temporary[0]}, which the system cleans: keep the state and the step-1 "
                      "list outside it" if temporary else f"--out {resolved} is outside {[str(r) for r in TEMPORARY_ROOTS]}",
                      "the argument")


def check_round_id(checks: Checks, name: str, value: str) -> bool:
    ok = bool(ROUND_ID.fullmatch(value)) and len(value) <= ROUND_ID_MAX
    return checks.add(name, ok, f"{value!r}: {len(value)} characters, the launcher's round-name rule "
                      f"and at most {ROUND_ID_MAX} characters (its user-data budget)", "the argument")


def check_head(checks: Checks, commit: str) -> bool:
    head = git("rev-parse", "HEAD").stdout.strip()
    return checks.add("checkout_commit", head == commit, f"HEAD {head or '?'}, stated {commit}", "git rev-parse HEAD")


def check_clean(checks: Checks) -> bool:
    status = git("status", "--porcelain", "--untracked-files=all")
    lines = status.stdout.splitlines()
    ok = status.returncode == 0 and not lines
    detail = "no change, no untracked file" if ok else (
        f"{len(lines)} changed or untracked paths: " + "; ".join(lines[:8]) + (" ..." if len(lines) > 8 else "")
        if status.returncode == 0 else f"git status failed: {status.stderr.strip()}")
    return checks.add("checkout_clean", ok, detail, "git status --porcelain --untracked-files=all")


def normal_repository(url: str) -> str:
    """One spelling for one GitHub repository: https or ssh, with or without .git."""
    url = url.strip()
    ssh = re.fullmatch(r"(?:ssh://)?git@github\.com[:/](.+)", url)
    if ssh:
        url = f"https://github.com/{ssh[1]}"
    url = url.rstrip("/")
    url = url.removesuffix(".git")
    return url.lower()


def launcher_clone_url() -> str | None:
    """The repository the instances clone (the user data's engine-clone)."""
    match = re.search(r'^"(https://github\.com/[^"]+\.git)" \|\| \{ echo "ERROR: MetricGuard clone failed',
                      LAUNCHER.read_text(), re.M)
    return match[1] if match else None


def check_on_origin(checks: Checks, commit: str) -> bool:
    """The instances clone the launcher's repository and check the commit out:
    origin must be that repository, and its main (as of the local refs; no
    fetch here, the refs' date is shown) must contain the commit."""
    clone = launcher_clone_url()
    origin = git("config", "--get", "remote.origin.url").stdout.strip()
    same_remote = bool(clone) and bool(origin) and normal_repository(origin) == normal_repository(clone)
    ref = git("rev-parse", "--verify", "--quiet", "refs/remotes/origin/main^{commit}").stdout.strip()
    on_main = bool(ref) and git("merge-base", "--is-ancestor", commit, ref).returncode == 0
    when = git("log", "-1", "--format=%ci", ref).stdout.strip() if ref else ""
    return checks.add("commit_on_origin_main", same_remote and on_main,
                      f"origin {origin or 'missing'} ({'the' if same_remote else 'NOT the'} repository the instances "
                      f"clone, {clone or 'not found in the launcher'}); origin/main {ref or 'missing'} ({when}) as of "
                      "the local refs, no fetch: " + ("contains the commit" if on_main else "does NOT contain the commit"),
                      "git config remote.origin.url, the launcher's clone URL, git merge-base --is-ancestor")


def free_gib(path: Path) -> float:
    return shutil.disk_usage(path).free / 2**30


def pending(out: Path, name: str) -> Path:
    """A run's scratch folder: <out>/<name>.pending, emptied first. Only a run
    whose checks all pass replaces <out>/<name> with it (promote), so a failing
    run never overwrites the files an earlier passing run recorded."""
    work = out / f"{name}.pending"
    if work.exists():
        shutil.rmtree(work)
    work.mkdir(parents=True)
    return work


def promote(out: Path, name: str) -> None:
    final = out / name
    if final.exists():
        shutil.rmtree(final)
    (out / f"{name}.pending").rename(final)


def run_generator(work: Path, out: Path, inputs: dict, extra: list[str]) -> subprocess.CompletedProcess:
    """The checkout's generator on a scratch copy of the checkout's launcher."""
    work.mkdir(parents=True, exist_ok=True)
    shutil.copyfile(LAUNCHER, work / "launcher.sh")
    command = [sys.executable, "-B", str(GENERATOR), "--launcher", str(work / "launcher.sh"),
               "--measured-policy", str(POLICY),
               *(arg for path in inputs["rounds"] for arg in ("--round", path)),
               "--attempt", inputs["attempt"],
               *(arg for path in inputs["box_timing"] for arg in ("--box-timing", path)),
               "--manifest", str(work / "weights.json"), "--times-tsv", str(work / "measured_times.tsv"),
               "--plan-json", str(work / "plan.json"), "--write-launcher", *extra]
    write_stub(out)
    done = subprocess.run(command, cwd=ROOT, capture_output=True, text=True, timeout=1800, check=False,
                          env=child_env(out, {}))
    (work / "generator_command.txt").write_text(shlex.join(command) + "\n")
    (work / "generator_stdout.txt").write_text(done.stdout)
    (work / "generator_stderr.txt").write_text(done.stderr)
    return done


def excess_items(stderr: str) -> list[str]:
    """The generator's excess refusal, repository by repository, with the
    acknowledgment each would need."""
    return [f"{repo}: newer {newer} s against attempt {old} s; investigate, and only on a decision add "
            f'--acknowledge-excess {repo} "<reason>"'
            for repo, newer, old in re.findall(r"(\S+) newer (\d+) s \(.*?\) against attempt (\d+) s", stderr)]


def run_preview(checks: Checks, work: Path, out: Path, round_id: str, values: dict[str, str]) -> dict | None:
    """The launcher's split preview (it exits before any AWS call), in the
    neutralized child; a call to the stand-in aws fails the check."""
    preview = work / "preview.json"
    preview.unlink(missing_ok=True)
    write_stub(out)
    before = len(stub_calls(out))
    env = child_env(out, {**values, "MG_PRINT_SPLIT": "1", "MG_PRINT_SPLIT_JSON": str(preview)})
    done = subprocess.run(["bash", str(LAUNCHER), round_id], cwd=ROOT, env=env, capture_output=True, text=True,
                          timeout=900, check=False)
    (work / "preview_stdout.txt").write_text(done.stdout + done.stderr)
    calls = stub_calls(out)[before:]
    banner = (f">>> MG_REPOS_FILE override: {values['MG_NUM_SHARDS']} repos across {values['MG_NUM_SHARDS']} shards"
              if "MG_REPOS_FILE" in values else ">>> Shard plan:")
    ok = done.returncode == 0 and preview.is_file() and banner in done.stdout and not calls
    checks.add("preview", ok,
               (f"the launcher called aws during its preview ({len(calls)} calls to the stand-in, first: "
                f"{calls[0][:200]})" if calls else "") or
               f"rc {done.returncode}; " + (banner if banner in done.stdout else "no plan banner") + "; 0 aws calls",
               "the launcher, MG_PRINT_SPLIT, in a child without AWS_* variables")
    return json.loads(preview.read_text()) if ok else None


def launcher_limits_need(shards: list[list[int]]) -> tuple[int, int]:
    """The launcher's own Limits check (open_ec2_active_findings_scan.sh, after
    the preview): the largest repository against MG_SCAN_TIMEOUT, and each
    shard's ceil(load / 60) + the bootstrap and upload reserves against
    MG_INSTANCE_MAX_MINUTES. The preview exits before printing it, so it is
    recomputed from the preview's own estimates."""
    source = LAUNCHER.read_text()
    reserves = int(gen.launcher_constant(source, "BOOTSTRAP_RESERVE_MINUTES")) + int(
        gen.launcher_constant(source, "UPLOAD_RESERVE_MINUTES"))
    repo = max((w for shard in shards for w in shard), default=0)
    minutes = max(((sum(shard) + 59) // 60 + reserves for shard in shards), default=0)
    return repo, minutes


def check_limits(checks: Checks, limits: dict, shards: list[list[int]], policy: dict) -> tuple[str, str]:
    timeout, minutes = int(limits["MG_SCAN_TIMEOUT"]), int(limits["MG_INSTANCE_MAX_MINUTES"])
    need_repo, need_minutes = launcher_limits_need(shards)
    problems = []
    if timeout != policy["scan_timeout_seconds"] or timeout != 14400:
        problems.append(f"MG_SCAN_TIMEOUT {timeout} is not both the policy's ({policy['scan_timeout_seconds']}) "
                        "and the owner's (14400)")
    if minutes < limits["MG_INSTANCE_MAX_MINUTES_minimum"] or minutes < policy["instance_floor_minutes"]:
        problems.append(f"MG_INSTANCE_MAX_MINUTES {minutes} is below the plan's minimum "
                        f"{limits['MG_INSTANCE_MAX_MINUTES_minimum']} or the floor {policy['instance_floor_minutes']}")
    if need_repo > timeout or need_minutes > minutes:
        problems.append(f"the launcher's limits check would refuse: needs MG_SCAN_TIMEOUT>={need_repo} and "
                        f"MG_INSTANCE_MAX_MINUTES>={need_minutes}")
    checks.add("limits", not problems, "; ".join(problems) or (
        f"MG_SCAN_TIMEOUT={timeout} and MG_INSTANCE_MAX_MINUTES={minutes} from the plan (minimum "
        f"{limits['MG_INSTANCE_MAX_MINUTES_minimum']}, floor {policy['instance_floor_minutes']}); the launcher's "
        f"limits check needs {need_repo} s and {need_minutes} min"), "plan.json limits, the preview, the policy")
    return str(timeout), str(minutes)


def over_limit_rows(rows: list[dict]) -> dict[str, dict]:
    """The repositories a plan holds over the plan limit (the manifest's
    planned_over_limit flag: the weight before the cap), whatever time put them
    there."""
    return {r["repo"]: {"repo": r["repo"], "weight_seconds": r["weight_seconds"],
                        "uncapped_seconds": r["uncapped_seconds"], "time_class": r["time_class"],
                        "weight_basis": r["weight_basis"]}
            for r in rows if "planned_over_limit" in r["flags"]}


def check_over_limit(checks: Checks, over: dict[str, dict], accepted: dict[str, str], prior: list[dict] | None,
                     limit: int, what: str) -> list[dict]:
    """The owner's rule: no repository planned over the plan limit unless he
    decided it. Each is cleared only by --accept-over-limit REPO REASON; an
    acceptance for a repository not over the limit, or one recorded earlier
    for other planned seconds, refuses. Returns the record to keep."""
    recorded = {p["repo"]: p for p in prior or []}
    problems = [f"{repo} planned {row['uncapped_seconds']} s ({row['time_class']}, {row['weight_basis']}): not "
                "accepted; a decision for the owner, cleared only by --accept-over-limit REPO REASON"
                for repo, row in over.items() if repo not in accepted]
    for repo in accepted:
        if repo not in over:
            problems.append(f"--accept-over-limit {repo}: it is not planned over {limit} s in {what}")
        elif repo in recorded and (recorded[repo]["weight_seconds"], recorded[repo]["uncapped_seconds"]) != (
                over[repo]["weight_seconds"], over[repo]["uncapped_seconds"]):
            problems.append(f"--accept-over-limit {repo}: the acceptance recorded at {recorded[repo]['accepted_at']} "
                            f"was for {recorded[repo]['uncapped_seconds']} s; {what} now plans "
                            f"{over[repo]['uncapped_seconds']} s: a new decision for the owner (a new --out folder)")
    record = [{**over[repo], "reason": reason,
               "accepted_at": recorded[repo]["accepted_at"] if repo in recorded else now()}
              for repo, reason in accepted.items() if repo in over]
    checks.add("over_limit_accepted", not problems, "; ".join(problems) or (
        f"none planned over {limit} s in {what}" if not over else "accepted with the owner's recorded reason: "
        + "; ".join(f"{r['repo']} {r['uncapped_seconds']} s: {r['reason']}" for r in record)),
        f"the manifest's planned_over_limit rows of {what}, --accept-over-limit")
    return record


def corpus_urls() -> list[str]:
    return gen.launcher_inputs(LAUNCHER.read_text())[0]


def list_problems(data: bytes, cap: int) -> list[str]:
    """The step-1 list as the launcher's MG_REPOS_FILE path must read it: exact
    corpus URLs, one per line, newline-terminated, nothing else."""
    problems = []
    if b"\r" in data:
        problems.append("a carriage return (CRLF)")
    try:
        text = data.decode()
    except UnicodeDecodeError:
        return ["not UTF-8"]
    if not text.endswith("\n"):
        problems.append("no final newline")
    lines = text.split("\n")[:-1] if text.endswith("\n") else text.split("\n")
    corpus = set(corpus_urls())
    for number, line in enumerate(lines, 1):
        clean = line.rstrip("\r")
        if not clean.strip():
            problems.append(f"line {number} is blank")
        elif clean.lstrip().startswith("#"):
            problems.append(f"line {number} is a comment")
        elif clean not in corpus:
            problems.append(f"line {number} is not exactly a corpus URL: {clean!r}")
    urls = [line for line in lines if line]
    if len(set(urls)) != len(urls):
        problems.append("a repeated URL")
    if not urls:
        problems.append("no URL")
    if len(lines) > cap:
        problems.append(f"{len(lines)} lines, over the policy's first_step_max_instances {cap}")
    return problems


def input_digests(manifest: dict) -> dict:
    """The digests that prove what a table was made from (generator N12)."""
    inputs = manifest["inputs"]
    return {"policy": inputs["policy_sha256"], "box_timing": [b["sha256"] for b in inputs["box_timing"]],
            "rounds": [r["sha256"] for r in inputs["files_read"]["rounds"]],
            "attempt": inputs["files_read"]["attempt"]["sha256"],
            "launcher_without_weight_table": inputs["launcher_without_weight_table_sha256"]}


# ── step 1 ───────────────────────────────────────────────────────────────────

def step1(args: argparse.Namespace) -> tuple[Checks, dict]:
    checks, report = Checks(), {"commands": [], "accepted": [], "notes": []}
    out = args.out.absolute()
    if not check_out_location(checks, out):
        return checks, report
    out = out.resolve()
    inputs = {"rounds": [str(p.resolve()) for p in args.round], "attempt": str(args.attempt.resolve()),
              "box_timing": [str(p.resolve()) for p in args.box_timing]}
    state, problem = load_state(out) if out.is_dir() else (None, "")
    if problem:
        checks.add("state", False, problem, "the state file")
    elif state is not None:
        differ = [f"{k} {v!r} (state: {state.get(k)!r})" for k, v in (
            ("round1", args.round1), ("commit", args.commit), ("subnet_spread", args.subnet_spread),
            ("inputs", inputs), ("checkout", str(ROOT))) if state.get(k) != v]
        checks.add("state", not differ, "; ".join(f"{d} differs from the state file; a new value needs a new "
                                                 "--out folder" for d in differ) or "the same values as the state file",
                   "the state file")
    else:
        checks.add("state", True, "no state file yet: this run writes it when every check passes", "the state file")
    check_round_id(checks, "round_id", args.round1)
    checks.add("commit_form", bool(SHA.fullmatch(args.commit)), f"{args.commit!r}: a full lower-case 40-hex SHA",
               "the argument")
    check_head(checks, args.commit)
    check_clean(checks)
    check_on_origin(checks, args.commit)
    try:
        out.mkdir(parents=True, exist_ok=True)
        probe = out / ".write-probe"
        probe.write_text("x")
        probe.unlink()
        checks.add("output_folders", True, f"{out} exists and is writable", "the file system")
    except OSError as exc:
        checks.add("output_folders", False, f"{out}: {exc}", "the file system")
        return checks, report
    free = {str(p): round(free_gib(p), 1) for p in (out, ROOT)}
    checks.add("free_disk", all(v >= args.min_free_gib for v in free.values()),
               f"free GiB {free}, floor {args.min_free_gib}", "shutil.disk_usage")
    missing = [p for p in (*inputs["rounds"], inputs["attempt"]) if not Path(p).is_dir()] + [
        p for p in inputs["box_timing"] if not Path(p).is_file()]
    if not checks.add("inputs_exist", not missing and bool(inputs["box_timing"]),
                      f"missing: {missing}" if missing else
                      f"{len(inputs['rounds'])} round-1057 folders, the attempt, {len(inputs['box_timing'])} box file(s)",
                      "--round, --attempt, --box-timing"):
        return checks, report
    policy = json.loads(POLICY.read_text())
    regen, final = pending(out, "step1"), out / "step1"
    done = run_generator(regen, out, inputs, ["--step1-repos", str(regen / "step1_repos.txt")])
    if not checks.add("regenerate", done.returncode == 0,
                      "the generator ran into " + str(regen) if done.returncode == 0 else
                      " ".join(done.stderr.strip().splitlines()[-1:]) + "".join(
                          f"; {item}" for item in excess_items(done.stderr)),
                      "the checkout's generator, policy and launcher; the inputs"):
        return checks, report
    manifest = json.loads((regen / "weights.json").read_text())
    plan = json.loads((regen / "plan.json").read_text())
    digests = input_digests(manifest)
    recorded = (state or {}).get("step1", {}).get("inputs_digest")
    checks.add("inputs_unchanged", recorded in (None, digests),
               "the first step1 of this state" if recorded is None else (
                   "the input files hash as at the recorded step1" if recorded == digests else
                   f"changed since the recorded step1: {sorted(k for k in digests if digests[k] != recorded.get(k))}; "
                   "a new --out folder"), "the manifest's inputs.files_read against the state")
    same = (regen / "launcher.sh").read_bytes() == LAUNCHER.read_bytes()
    checks.add("table_reproduced", same,
               f"the regenerated launcher {'equals' if same else 'DIFFERS FROM'} the checkout's byte for byte "
               f"(sum {manifest['total_weight_seconds']} s, table SHA-256 {manifest['weights_sha256']})",
               f"{regen / 'launcher.sh'} against {LAUNCHER_PATH}")
    listed = (args.step1_list or regen / "step1_repos.txt").resolve()
    data = listed.read_bytes() if listed.is_file() else b""
    problems = list_problems(data, policy["first_step_max_instances"]) if listed.is_file() else [f"{listed} missing"]
    count = data.count(b"\n")
    checks.add("step1_list_format", not problems,
               "; ".join(problems) or f"{listed}: {count} exact corpus URLs, at most "
               f"{policy['first_step_max_instances']}", str(listed))
    generated = (regen / "step1_repos.txt").read_bytes()
    checks.add("step1_list_is_generated", data == generated,
               "the list equals the regenerated step-1 list" if data == generated else
               "the list differs from the regenerated step-1 list " + str(regen / "step1_repos.txt"),
               str(listed))
    names = {r["name"] for r in plan["step1"]["repos"]}
    over = over_limit_rows([r for r in manifest["repos"] if r["repo"] in names])
    acceptances = check_over_limit(checks, over, dict(args.accept_over_limit),
                                   (state or {}).get("step1", {}).get("accepted_over_limit"),
                                   policy["plan_limit_seconds"], "the step-1 plan")
    urls = data.decode(errors="replace").split("\n")[:-1]
    values = {"MG_REPOS_FILE": str(listed), "MG_NUM_SHARDS": str(len(urls)), "MG_SCAN_BRANCH": args.commit,
              "MG_SCAN_TIMEOUT": str(plan["step1"]["limits"]["MG_SCAN_TIMEOUT"]),
              "MG_INSTANCE_MAX_MINUTES": str(plan["step1"]["limits"]["MG_INSTANCE_MAX_MINUTES"]),
              "MG_SCAN_SUBNET_SPREAD": args.subnet_spread}
    # M1: the launcher is started only on the verified checkout and round id.
    if not checks.passed("round_id", "commit_form", "checkout_commit", "checkout_clean"):
        checks.skip("preview", "not started: the checkout or the round id failed a check above, and the launcher "
                    "is never run on an unverified checkout")
        return checks, report
    if problems:
        checks.skip("preview", "not started: the step-1 list failed its format check")
        return checks, report
    preview = run_preview(checks, regen, out, args.round1, values)
    if preview is None:
        return checks, report
    placed = [[r["url"] for r in s["repos"]] for s in preview["shards"]]
    shard_names = [s["shard"] for s in preview["shards"]]
    checks.add("preview_one_per_shard", placed == [[u] for u in urls] and shard_names == [f"S{k}" for k in
                                                                                           range(1, len(urls) + 1)],
               f"{len(placed)} shards, one repository each, in file order" if placed == [[u] for u in urls] else
               f"the preview places {placed[:3]}... against the list's order", "the preview JSON")
    weights = {r["url"]: r["weight_seconds"] for r in plan["step1"]["repos"]}
    rows = [r for s in preview["shards"] for r in s["repos"]]
    nulls = [r["url"] for r in rows if r["estimate_seconds"] is None]
    unequal = [r["url"] for r in rows if r["estimate_seconds"] is not None and r["estimate_seconds"] != weights.get(r["url"])]
    checks.add("preview_estimates", not nulls and not unequal,
               f"null estimates {nulls}; estimates unlike the plan {unequal}" if nulls or unequal else
               "every estimate is the plan's weight, none null", "the preview JSON, plan.json step1")
    timeout, minutes = check_limits(checks, plan["step1"]["limits"], [[r["estimate_seconds"] or 0]
                                                                       for r in rows], policy)
    report.update({
        "table": {"sum_seconds": manifest["total_weight_seconds"], "weights_sha256": manifest["weights_sha256"]},
        "step1": {"instances": len(urls), "limits": plan["step1"]["limits"], "cost_usd": plan["step1"]["cost_usd"],
                  "never_reached_left_unmeasured": plan["step1"]["never_reached_left_unmeasured"]},
        "summary": [line for line in done.stdout.splitlines() if line.startswith("# ")],
    })
    if not checks.ok:
        return checks, report
    # The run passed: its scratch folder becomes <out>/step1, and the launch
    # reads the list there (or the list given with --step1-list).
    promote(out, "step1")
    listed = args.step1_list.resolve() if args.step1_list else final / "step1_repos.txt"
    launch = {**values, "MG_REPOS_FILE": str(listed), "MG_SCAN_TIMEOUT": timeout, "MG_INSTANCE_MAX_MINUTES": minutes}
    report["accepted"] = acceptances
    report["commands"] = launch_block(launch, args.round1, final, "1")
    report["notes"] = [NO_MARKER_NOTE]
    invalidated = [section for section in ("between", "step2", "after") if section in (state or {})]
    state = {"schema_version": STATE_SCHEMA, "round1": args.round1, "commit": args.commit,
             "subnet_spread": args.subnet_spread, "inputs": inputs, "out": str(out), "checkout": str(ROOT),
             "history": [*(state or {}).get("history", []),
                         *([{"at": now(), "event": "step1 rerun dropped " + ", ".join(invalidated)}]
                           if invalidated else [])],
             "step1": {
                 "checked_at": now(), "list": str(listed), "list_sha256": sha256(data), "list_count": len(urls),
                 "manifest": str(final / "weights.json"), "manifest_sha256": file_sha(final / "weights.json"),
                 "plan": str(final / "plan.json"), "plan_sha256": file_sha(final / "plan.json"),
                 "table_sha256": manifest["weights_sha256"], "launcher_sha256": file_sha(LAUNCHER),
                 "limits": {"MG_SCAN_TIMEOUT": timeout, "MG_INSTANCE_MAX_MINUTES": minutes},
                 "inputs_digest": digests, "accepted_over_limit": acceptances}}
    if invalidated:
        report["notes"].append(f"this step1 run dropped the state's {', '.join(invalidated)} section(s): run them "
                               "again")
    save_state(out, state)
    return checks, report


# ── between the steps ────────────────────────────────────────────────────────

def step1_launch_values(state: dict) -> dict[str, str]:
    return {"MG_REPOS_FILE": state["step1"]["list"], "MG_NUM_SHARDS": str(state["step1"]["list_count"]),
            "MG_SCAN_BRANCH": state["commit"], "MG_SCAN_TIMEOUT": state["step1"]["limits"]["MG_SCAN_TIMEOUT"],
            "MG_INSTANCE_MAX_MINUTES": state["step1"]["limits"]["MG_INSTANCE_MAX_MINUTES"],
            "MG_SCAN_SUBNET_SPREAD": state["subnet_spread"]}


def read_bytes_text(path: Path) -> str:
    """A record's text without newline translation, as the launcher's shell
    reads it (a CRLF stays a CR before the newline)."""
    return path.read_bytes().decode(errors="replace")


ARCHIVES = {"_FAILED": "failed", "_UPLOAD_FAILED": "upload-failed", "_SPOT_INTERRUPTED": "spot-interrupted"}


def stale_markers(folder: Path, markers: list[str], attempt: str) -> list[tuple[str, str]]:
    """Root markers left by a plain sync over an earlier one: after an
    MG_ONLY_SHARDS recovery the launcher copies the prior root marker to
    attempt-<prior>-<archive>/ and removes it from the root in S3; a sync
    without --delete keeps the old local root copy. (marker, prior attempt)."""
    stale = []
    for marker in markers:
        if marker not in ARCHIVES:
            continue
        try:
            message, _ = gen.terminal_marker_message(read_bytes_text(folder / marker), folder / marker)
        except ValueError:
            continue
        prior = [value for key, value in gen._key_values(message) if key == "attempt"]
        for old in prior:
            archived = folder / f"attempt-{old}-{ARCHIVES[marker]}" / marker
            if old != attempt and archived.is_file() and archived.read_bytes() == (folder / marker).read_bytes():
                stale.append((marker, old))
                break
    return stale


def read_shard(folder: Path, k: int, url: str, state: dict) -> dict:
    """One step-1 shard folder against its launch: what holds, and what the
    launcher's MG_ONLY_SHARDS recovery would need when something does not."""
    commit, round1 = state["commit"], state["round1"]
    shard_map = sha256(f"{url}\n".encode())
    result: dict = {"shard": f"S{k}", "url": url, "problems": [], "kinds": [], "engines": [], "recovery": None}
    decision = "a decision for the owner, recorded in the monitor (the launcher's recovery refuses it too)"

    def problem(kind: str, text: str) -> None:
        result["problems"].append(text)
        result["kinds"].append(kind)

    if not folder.is_dir():
        problem("shard_folders", "no shard folder")
        result["recovery"] = (f"S{k}: no shard folder in the synced round: the launch never reached it, or the sync "
                              f"missed it. Sync again into a fresh folder; if S3 has no shard-S{k}/_LAUNCH either, "
                              f"MG_ONLY_SHARDS recovery refuses it: {decision}")
        return result
    if not (folder / "_LAUNCH").is_file():
        problem("shard_folders", "a shard folder without its _LAUNCH")
        result["recovery"] = (f"S{k}: the folder holds no _LAUNCH: MG_ONLY_SHARDS recovery requires an authoritative "
                              f"_LAUNCH; sync again into a fresh folder, else {decision}")
        return result
    launch_text = read_bytes_text(folder / "_LAUNCH")
    launch = dict(gen._key_values(launch_text))
    result["engines"].append(("_LAUNCH", launch.get("engine")))
    # market=spot: the owner's all-spot rule, as the launch recorded it.
    wanted = {"round": round1, "shard": f"S{k}", "expected": "1", "engine": commit, "map": shard_map,
              "market": "spot"}
    wrong = [f"{key}={launch.get(key)!r} (expected {value})" for key, value in wanted.items() if launch.get(key) != value]
    if not launch_text.startswith("LAUNCH ") or wrong or not gen.ATTEMPT_TIME.fullmatch(launch.get("attempt", "")):
        problem("launch_records", "_LAUNCH is not this launch's: " + ", ".join(
            wrong or [f"attempt {launch.get('attempt')!r} not in the launcher's <UTC>-<pid> form"]))
    attempt = launch.get("attempt", "")
    markers = [name for name in gen.TERMINAL_MARKERS if (folder / name).is_file()]
    result["markers"] = markers
    stale = stale_markers(folder, markers, attempt) if len(markers) > 1 else []
    if stale:
        problem("one_marker_each", f"terminal markers {markers}: stale sync, " + ", ".join(
            f"{m} is attempt {old}'s, archived in attempt-{old}-{ARCHIVES[m]}/" for m, old in stale))
        result["recovery"] = (f"S{k}: a stale sync, not a broken shard: the recovery archived the earlier attempt's "
                              f"{', '.join(m for m, _ in stale)} and removed it from the root in S3, but this folder "
                              "was synced over an earlier sync without --delete. Sync the round into a fresh folder "
                              "(or aws s3 sync --delete) and run between again")
        return result
    if len(markers) != 1:
        problem("one_marker_each", f"terminal markers {markers}, not exactly one")
        result["recovery"] = (f"S{k}: " + ("no terminal marker: still running (check its instance, AWS-side) or it "
                                           "ended without one (a boot failure, a spot notice before the monitor)"
                                           if not markers else f"{markers}") +
                              f"; MG_ONLY_SHARDS recovery needs exactly one of _FAILED, _UPLOAD_FAILED or "
                              f"_SPOT_INTERRUPTED and no _DONE: {decision}")
        return result
    marker = markers[0]
    try:
        message, _ = gen.terminal_marker_message(read_bytes_text(folder / marker), folder / marker)
    except ValueError as exc:
        problem("markers_of_launch", str(exc))
        result["recovery"] = f"S{k}: {marker} is not a valid marker: {decision}"
        return result
    result["message"] = message.strip()
    values = gen._key_values(message)
    result["engines"] += [(marker, v) for key, v in values if key in ("engine", "requested_engine") and v != "unverified"]
    if not gen.marker_names_launch(message, attempt, launch.get("engine", ""), launch.get("map", "")):
        problem("markers_of_launch", f"{marker} does not name this launch (attempt {attempt}, engine "
                f"{launch.get('engine')}, map {launch.get('map')})")
        result["recovery"] = f"S{k}: {marker} belongs to another launch: {decision}"
        return result
    status_path = folder / "repo_status.json"
    if not status_path.is_file():
        reason = dict(values).get("reason", "?")
        problem("own_status", f"{marker} (reason={reason}) without repo_status.json")
        if marker == "_DONE":
            result["recovery"] = f"S{k}: _DONE without a status: {decision}"
        else:
            command = command_text({"MG_ONLY_SHARDS": str(k), **step1_launch_values(state)}, round1,
                                   f"recovery of S{k}, only on the owner's word, in the launch session",
                                   launch_log=Path(state["out"]) / "step1" / f"recovery-S{k}.log")
            result["recovery"] = (f"S{k}: {marker} reason={reason} and no status: the shard never ran. Its _LAUNCH and "
                                  f"{marker} name this launch, so the launcher's recovery accepts it (it also requires "
                                  f"no live instance of attempt {attempt}, an AWS-side check). Recover it, then sync "
                                  f"into a fresh folder and run between again: {command}")
        return result
    status = json.loads(read_bytes_text(status_path))
    result["engines"].append(("repo_status.json", status.get("engine")))
    rows = status.get("repos") if isinstance(status.get("repos"), list) else []
    mismatch = [key for key in ("round", "engine", "attempt", "shard") if status.get(key) != launch.get(key)]
    if status.get("schema_version") != gen.REPO_STATUS_SCHEMA or mismatch or [r.get("url") for r in rows] != [url]:
        problem("own_status", f"repo_status.json is not this shard's own ({mismatch or 'its repositories'})")
        result["recovery"] = f"S{k}: repo_status.json does not match _LAUNCH: {decision}"
    return result


def between(args: argparse.Namespace) -> tuple[Checks, dict]:
    checks, report = Checks(), {"commands": [], "accepted": [], "notes": []}
    out = args.out.absolute()
    if not check_out_location(checks, out):
        return checks, report
    out = out.resolve()
    state, problem = load_state(out)
    if state is not None:
        state["out"] = str(out)
    if not same_values(checks, state, problem, out, {"round1": args.round1, "commit": args.commit}, ("step1",)):
        return checks, report
    assert state is not None
    commit, round1 = state["commit"], state["round1"]
    check_head(checks, commit)
    check_clean(checks)
    listed = Path(state["step1"]["list"])
    data = listed.read_bytes() if listed.is_file() else b""
    if not checks.add("step1_list_unchanged", sha256(data) == state["step1"]["list_sha256"],
                      f"{listed}: SHA-256 {sha256(data)[:16]}..., recorded {state['step1']['list_sha256'][:16]}...",
                      str(listed)):
        return checks, report
    urls = data.decode().split("\n")[:-1]
    folder = (args.round1_folder or ROOT / "Reports/scans" / round1).resolve()
    corpus = folder / "_corpus.txt"
    checks.add("round_folder", folder.is_dir() and corpus.is_file() and corpus.read_bytes() == data,
               f"{folder}: " + ("its _corpus.txt is the step-1 list" if corpus.is_file() and corpus.read_bytes() == data
                                else "missing, or its _corpus.txt is not the step-1 list"), str(folder))
    extra = sorted(p.name for p in folder.glob("shard-S*") if p.is_dir()
                   and p.name not in {f"shard-S{k}" for k in range(1, len(urls) + 1)}) if folder.is_dir() else []
    shards = [read_shard(folder / f"shard-S{k}", k, url, state) for k, url in enumerate(urls, 1)]
    details = {
        "shard_folders": f"{len(urls)} shard folders, each with its _LAUNCH" + (
            f"; unexpected folders {extra}" if extra else ""),
        "one_marker_each": "exactly one terminal marker in every shard",
        "launch_records": f"every _LAUNCH names {round1}, its shard, expected=1, engine {commit}, the map of its URL "
                          "and market=spot",
        "markers_of_launch": "every marker names its launch's attempt, engine and map (the recovery's rule)",
        "own_status": "every shard holds its own repo_status.json (round, engine, attempt, shard, URL)",
    }
    for check, detail in details.items():
        bad = [s for s in shards if check in s["kinds"]]
        checks.add(check, not bad and not (check == "shard_folders" and extra),
                   "; ".join(f"{s['shard']}: {', '.join(s['problems'])}" for s in bad) or detail,
                   "the step-1 round folder")
    engines = sorted({(where, value) for s in shards for where, value in s["engines"] if value != commit})
    candidate = None
    manifest_path = folder / "ROUND_MANIFEST.json"
    if manifest_path.is_file():
        candidate = json.loads(manifest_path.read_text()).get("integration_completeness", {}).get("candidate")
    checks.add("scanned_commit", not engines and candidate in (None, commit),
               f"every _LAUNCH, status and marker engine is {commit}"
               + (f"; ROUND_MANIFEST candidate {candidate}" if candidate else "") if not engines and
               candidate in (None, commit) else f"other engines {engines[:6]}; ROUND_MANIFEST candidate {candidate}",
               "_LAUNCH, repo_status.json, the markers, ROUND_MANIFEST.json")
    report["recovery"] = [s["recovery"] for s in shards if s["recovery"]]
    report["shards"] = [{k: s.get(k) for k in ("shard", "url", "markers", "problems")} for s in shards]
    if not checks.ok:
        checks.skip("regenerate", "not run: the step-1 folder or the checkout failed a check above")
        return checks, report
    regen, final = pending(out, "between"), out / "between"
    extra_args = ["--partial-round", str(folder), "--partial-round-engine", commit]
    for repo, reason in args.acknowledge_excess:
        extra_args += ["--acknowledge-excess", repo, reason]
    done = run_generator(regen, out, state["inputs"], extra_args)
    if not checks.add("regenerate", done.returncode == 0,
                      f"the generator read {folder} into {regen}" if done.returncode == 0 else
                      " ".join(done.stderr.strip().splitlines()[-1:])[:600] + "".join(
                          f"; {item}" for item in excess_items(done.stderr)),
                      "the checkout's generator, the inputs, the step-1 folder"):
        report["excess_needing_acknowledgment"] = excess_items(done.stderr)
        return checks, report
    manifest = json.loads((regen / "weights.json").read_text())
    plan = json.loads((regen / "plan.json").read_text())
    now_digests, then = input_digests(manifest), state["step1"]["inputs_digest"]
    checks.add("inputs_unchanged", now_digests == then,
               "the policy, box, round-1057 and attempt files read, and the launcher outside its table, hash as at "
               "step 1" if now_digests == then else
               f"changed since step 1: {sorted(k for k in now_digests if now_digests[k] != then.get(k))}",
               "the regenerated manifest's inputs.files_read against the state")
    policy = manifest["policy"]
    acceptances = check_over_limit(checks, over_limit_rows(manifest["repos"]), dict(args.accept_over_limit),
                                   state.get("between", {}).get("accepted_over_limit"),
                                   policy["plan_limit_seconds"], "the step-2 plan")
    before = json.loads(Path(state["step1"]["manifest"]).read_text())
    report.update(l3_items(before, manifest, plan, dict(args.accept_over_limit)))
    report["summary"] = [line for line in done.stdout.splitlines() if line.startswith("# ")]
    if not checks.ok:
        return checks, report
    promote(out, "between")  # the run passed: its scratch folder becomes <out>/between
    quoted_root, python = shlex.quote(str(ROOT)), shlex.quote(sys.executable)
    report["accepted"] = acceptances
    report["commands"] = [
        f"cd {quoted_root} && cp {shlex.quote(str(final / 'launcher.sh'))} {LAUNCHER_PATH}   # NOT RUN: step 2's "
        "table (the same bytes the generator's --write-launcher writes)",
        f"cd {quoted_root} && git switch -c round1058-table-{commit[:9]} && git commit -am "
        f"{shlex.quote(f'Round 1058 step-2 table from {round1}')}   # NOT RUN: the coordinator's record commit R",
        f"cd {quoted_root} && {python} {shlex.quote(str(CHECKER))} step2 --out {shlex.quote(str(out))} "
        "--round2 <round id>   # NOT RUN: then step 2's checks, from R, with this interpreter"]
    state["between"] = {
        "checked_at": now(), "round1_folder": str(folder),
        "accepted_over_limit": acceptances,
        "acknowledge_excess": [{"repo": r, "reason": why} for r, why in args.acknowledge_excess],
        "launcher": str(final / "launcher.sh"), "launcher_sha256": file_sha(final / "launcher.sh"),
        "table_sha256": manifest["weights_sha256"], "manifest": str(final / "weights.json"),
        "manifest_sha256": file_sha(final / "weights.json"), "plan": str(final / "plan.json"),
        "plan_sha256": file_sha(final / "plan.json"), "limits": plan["step2"]["limits"],
        "step1_folder_files_sha256": manifest["inputs"]["files_read"]["partial_rounds"][0]["sha256"]}
    if "step2" in state:
        state.setdefault("history", []).append({"at": now(), "event": "between rerun dropped step2"})
        state.pop("step2")
        report["notes"].append("this between run dropped the state's step2 section: run step2 again")
    save_state(out, state)
    return checks, report


def l3_items(before: dict, after: dict, plan: dict, accepted: dict[str, str]) -> dict:
    """Review condition L3, from the manifests (never from summary text)."""
    ratios_now = after["class_ratios_near_final_over_round1057"]
    estimates_then = {e["repo"]: e for e in before["estimates"]}

    def effective(manifest: dict, cls: str) -> tuple[float, str]:
        """The ratio an estimate of this class uses: its class's (floored at
        1), else the all-classes ratio."""
        own = manifest["class_ratios_near_final_over_round1057"].get(cls)
        if own:
            return own["chosen"], f"class {cls}, set by {own['set_by']} ({own.get('set_by_source')})"
        return manifest["all_classes_ratio"], f"all classes, set by {manifest['all_classes_ratio_set_by']}"

    classes = (set(before["class_ratios_near_final_over_round1057"]) | set(ratios_now)
               | {e["lang_class"] for e in [*before["estimates"], *after["estimates"]]})
    fell = []
    for cls in sorted(classes):
        old, new = effective(before, cls), effective(after, cls)
        if new[0] < old[0]:
            lowered = [e["repo"] for e in after["estimates"] if e["lang_class"] == cls
                       and e["repo"] in estimates_then and e["ratio"] < estimates_then[e["repo"]]["ratio"]]
            fell.append({"class": cls, "before": old, "after": new, "estimates_lowered": lowered})
    if after["all_classes_ratio"] < before["all_classes_ratio"]:
        fell.append({"class": "all classes", "before": (before["all_classes_ratio"], before["all_classes_ratio_set_by"]),
                     "after": (after["all_classes_ratio"], after["all_classes_ratio_set_by"]),
                     "estimates_lowered": [e["repo"] for e in after["estimates"] if e["ratio_scope"] == "all_classes"
                                           and e["repo"] in estimates_then
                                           and e["ratio"] < estimates_then[e["repo"]]["ratio"]]})
    rows = after["repos"]
    heartbeat = []
    for r in rows:
        for origin, rec in (("step 1 or a partial round", r["box"] if r["box"] and r["box"].get("origin") ==
                             "partial_round" else None), ("the attempt", r["attempt"])):
            if rec and rec.get("kind") == "lower_bound" and rec.get("reading") in ("heartbeat_json", "log_heartbeat"):
                heartbeat.append(f"{r['repo']}: {rec['seconds']} s from {rec['reading']} ({origin}; {rec['source']})")
    return {
        "class_ratios": {c: (v["chosen"], v["set_by"]) for c, v in ratios_now.items()},
        "class_ratio_note": "a class ratio is the largest ratio of a single repository of that class, so every "
                            "estimate of the class rests on that one repository's run (set_by above); it only rises "
                            "as runs are added",
        "ratios_fell": fell,
        "planned_over_limit": [
            {**row, "accepted": accepted.get(repo)} for repo, row in over_limit_rows(rows).items()],
        "no_completed_time_planned_over_limit": after["no_completed_time_planned_over_limit"],
        "entering_step2_on_an_estimate": after["estimated_in_step2"],
        "lower_bounds_from_a_heartbeat": heartbeat,
        "ignored_guard_step_heartbeats": [
            f"{r['repo']}: phase {rec['ignored_heartbeat']['phase']}, {rec['ignored_heartbeat']['seconds']} s, "
            f"{rec['ignored_heartbeat']['source']} (not this scan's time)"
            for r in rows for rec in (r["box"], r["attempt"]) if rec and "ignored_heartbeat" in rec],
        "attempt_excess": {"margin_seconds": after["attempt_excess"]["margin_seconds"],
                           "cap_seconds": after["attempt_excess"]["cap_seconds"],
                           "acknowledged": after["attempt_excess"]["acknowledged"]},
        "partial_round_overrides_box": after["partial_round_overrides_box"],
        "started_without_time": [p["started_without_time"] for p in after["inputs"]["partial_rounds"]],
        "step2_limits": plan["step2"]["limits"], "step2_cost_usd": plan["step2"]["cost_usd"],
        "table": {"sum_seconds": after["total_weight_seconds"], "weights_sha256": after["weights_sha256"]},
    }


# ── step 2 ───────────────────────────────────────────────────────────────────

def table_lines(text: str) -> range:
    """1-based line numbers strictly inside the REPO_WEIGHTS_SEC=( ... ) block."""
    lines = text.split("\n")
    start = lines.index("REPO_WEIGHTS_SEC=(") + 1
    end = next(i for i in range(start, len(lines)) if lines[i] == ")")
    return range(start + 1, end + 1)


def header_lines(text: str, table: range) -> range:
    """The table's header comment block: from its "# ── REPO_WEIGHTS_SEC" line
    to the line before REPO_WEIGHTS_SEC=(."""
    lines = text.split("\n")
    start = next((i + 1 for i, line in enumerate(lines) if line.startswith("# ── REPO_WEIGHTS_SEC")), None)
    return range(start, table.start - 1) if start and table else range(0)


def shell_lines(text: str) -> tuple[set[int], set[int]]:
    """Line numbers inside a heredoc body (or its terminator), and lines that
    continue the previous line after a backslash: a "#" there is not a shell
    comment (review 1, finding 7)."""
    heredoc, continued = set(), set()
    pending: list[tuple[str, bool]] = []
    previous_continues = False
    for number, line in enumerate(text.split("\n"), 1):
        if pending:
            heredoc.add(number)
            terminator, strip_tabs = pending[0]
            if (line.lstrip("\t") if strip_tabs else line) == terminator:
                pending.pop(0)
            continue
        if previous_continues:
            continued.add(number)
        comment = line.lstrip().startswith("#")
        if not comment:
            pending += [(m[3], m[1] == "-") for m in HEREDOC.finditer(line)]
        previous_continues = line.endswith("\\") and not comment
    return heredoc, continued


def diff_classes(diff: str, old_text: str, new_text: str) -> tuple[list[str], dict[str, int]]:
    """Changed lines of a -U0 unified diff of the launcher: numeric rows and
    comment lines inside the weight table, and shell comment lines of its
    header block (not inside a heredoc, not after a line continuation), are
    allowed; every other changed line is returned with why."""
    sides = {}
    for side, text in (("-", old_text), ("+", new_text)):
        table = table_lines(text)
        heredoc, continued = shell_lines(text)
        sides[side] = (table, header_lines(text, table), heredoc, continued)
    other, counts = [], {"comment": 0, "table_row": 0}
    old_line = new_line = 0
    for line in diff.splitlines():
        hunk = re.match(r"@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@", line)
        if hunk:
            old_line, new_line = int(hunk[1]), int(hunk[2])
            continue
        if line.startswith(("+++", "---", "diff --git", "index ")) or line[:1] not in ("+", "-"):
            continue
        body, side = line[1:], line[0]
        number = new_line if side == "+" else old_line
        table, header, heredoc, continued = sides[side]
        why = ""
        if number in table:
            if NUMERIC_ROW.fullmatch(body):
                counts["table_row"] += 1
            elif COMMENT_LINE.fullmatch(body):
                counts["comment"] += 1
            else:
                why = "not a numeric row or comment inside the table"
        elif number in header:
            if number in heredoc:
                why = "inside a heredoc"
            elif number in continued:
                why = "after a line continuation"
            elif COMMENT_LINE.fullmatch(body):
                counts["comment"] += 1
            else:
                why = "not a comment line in the table's header"
        else:
            why = ("a '#' line inside a heredoc" if number in heredoc and COMMENT_LINE.fullmatch(body) else
                   "a '#' line after a line continuation" if number in continued and COMMENT_LINE.fullmatch(body)
                   else "outside the table and its header")
        if why:
            other.append(f"{line[:100]!r} at {'old' if side == '-' else 'new'} line {number}: {why}")
        if side == "+":
            new_line += 1
        else:
            old_line += 1
    return other, counts


def step2(args: argparse.Namespace) -> tuple[Checks, dict]:
    checks, report = Checks(), {"commands": [], "accepted": [], "notes": []}
    out = args.out.absolute()
    if not check_out_location(checks, out):
        return checks, report
    out = out.resolve()
    state, problem = load_state(out)
    if state is not None:
        state["out"] = str(out)
    if not same_values(checks, state, problem, out, {"round1": args.round1, "commit": args.commit},
                       ("step1", "between")):
        return checks, report
    assert state is not None
    commit = state["commit"]
    prior = state.get("step2", {}).get("round2")
    check_round_id(checks, "round_id", args.round2)
    checks.add("round2_fresh", args.round2 != state["round1"] and prior in (None, args.round2),
               f"{args.round2} differs from step 1's {state['round1']}" + (f"; the state names {prior}" if prior and
                                                                            prior != args.round2 else ""),
               "the argument, the state file")
    check_clean(checks)
    check_on_origin(checks, commit)
    head = git("rev-parse", "HEAD").stdout.strip()
    based = git("merge-base", "--is-ancestor", commit, "HEAD").returncode == 0
    checks.add("based_on_commit", based, f"HEAD {head} {'contains' if based else 'does NOT contain'} {commit}",
               "git merge-base --is-ancestor <commit> HEAD")
    names = git("diff", "--name-only", commit, "HEAD").stdout.split()
    diff = git("diff", "--no-color", "-U0", commit, "HEAD", "--", LAUNCHER_PATH).stdout
    try:
        other, counts = diff_classes(diff, git("show", f"{commit}:{LAUNCHER_PATH}").stdout,
                                     git("show", f"HEAD:{LAUNCHER_PATH}").stdout)
    except (ValueError, StopIteration):
        other, counts = ["the weight table was not found in one of the two launchers"], {"comment": 0, "table_row": 0}
    checks.add("diff_classes", names in ([], [LAUNCHER_PATH]) and not other,
               (f"paths {names}; " if names not in ([], [LAUNCHER_PATH]) else "") +
               (f"{len(other)} other lines, first: {other[0]}" if other else
                f"{counts['comment']} comment lines and {counts['table_row']} table rows in the table and its header "
                f"of {LAUNCHER_PATH} only"), f"git diff {commit[:9]} HEAD")
    between_state = state["between"]
    regenerated = file_sha(LAUNCHER) == between_state["launcher_sha256"]
    checks.add("table_is_regenerated", regenerated,
               f"{LAUNCHER_PATH} {'equals' if regenerated else 'DIFFERS FROM'} the launcher regenerated between the "
               f"steps (table SHA-256 {between_state['table_sha256']})", f"{LAUNCHER_PATH}, the state")
    plan_path = Path(between_state["plan"])
    plan_ok = plan_path.is_file() and file_sha(plan_path) == between_state["plan_sha256"]
    if not checks.add("plan_unchanged", plan_ok, f"{plan_path} hashes as recorded between the steps",
                      str(plan_path)):
        return checks, report
    plan = json.loads(plan_path.read_text())
    # The step-1 folder as between read it: re-read by the generator's own
    # reader (one marker each, every launch record, the engine), its files'
    # digest against the one between recorded. This replaces cycle 1's
    # engine_same_as_step1, which could not fail once between had passed.
    folder = Path(between_state["round1_folder"])
    try:
        partial = gen.partial_round_results(folder, LAUNCHER.read_text(), commit)
        same_folder = partial["files_read"]["sha256"] == between_state["step1_folder_files_sha256"]
        detail = (f"{folder}: every file between read hashes as then; the launch records name {commit}"
                  if same_folder else f"{folder} changed since between: its files' digest "
                  f"{partial['files_read']['sha256'][:16]}..., recorded {between_state['step1_folder_files_sha256'][:16]}...")
    except (OSError, ValueError, KeyError) as exc:
        same_folder, detail = False, f"{folder} no longer reads as a finished step-1 round: {exc}"
    checks.add("step1_folder_unchanged", same_folder, detail, "the step-1 folder, the state")
    policy = json.loads(POLICY.read_text())
    over = {r["name"]: r for s in plan["step2"]["shards"] for r in s["repos"] if "planned_over_limit" in r["flags"]}
    accepted = {a["repo"]: a for a in between_state["accepted_over_limit"]}
    missing = [f"{name} ({row['weight_seconds']} s)" for name, row in over.items()
               if name not in accepted or accepted[name]["weight_seconds"] != row["weight_seconds"]]
    stray = sorted(set(accepted) - set(over))
    checks.add("over_limit_accepted", not missing and not stray,
               (f"planned over {policy['plan_limit_seconds']} s and not accepted between the steps (or for other "
                f"seconds): {missing}" if missing else "") + (f"; accepted but not in the plan: {stray}" if stray else "")
               or f"{len(over)} planned over {policy['plan_limit_seconds']} s, each accepted between the steps",
               "the plan's planned_over_limit rows, the state's acceptances")
    limits = plan["step2"]["limits"]
    values = {"MG_SCAN_BRANCH": commit, "MG_SCAN_TIMEOUT": str(limits["MG_SCAN_TIMEOUT"]),
              "MG_INSTANCE_MAX_MINUTES": str(limits["MG_INSTANCE_MAX_MINUTES"]),
              "MG_SCAN_SUBNET_SPREAD": state["subnet_spread"]}
    work = out / "step2"
    work.mkdir(parents=True, exist_ok=True)
    # M1: the launcher is started only when the checkout is R and clean, its
    # only change is the table, and the table is the one regenerated.
    if not checks.passed("round_id", "checkout_clean", "diff_classes", "table_is_regenerated"):
        checks.skip("preview", "not started: the checkout, its diff, its table or the round id failed a check "
                    "above, and the launcher is never run on an unverified checkout")
        return checks, report
    shown = run_preview(checks, work, out, args.round2, values)
    if shown is None:
        return checks, report
    planned = [(s["shard"], [(r["name"], r["url"], r["weight_seconds"]) for r in s["repos"]], s["planned_seconds"])
               for s in plan["step2"]["shards"] if s["repos"]]
    shown_plan = [(int(s["shard"][1:]), [(r["name"], r["url"], r["estimate_seconds"]) for r in s["repos"]],
                   s["planned_seconds"]) for s in shown["shards"]]
    first = next((f"S{a[0]}: plan {a[1][:2]}... {a[2]} s, preview {b[1][:2]}... {b[2]} s"
                  for a, b in zip(planned, shown_plan, strict=False) if a != b), None)
    equal = planned == shown_plan
    checks.add("preview_equals_plan", equal,
               f"{len(shown_plan)} shards, {sum(len(s[1]) for s in shown_plan)} repositories: names, URLs, seconds "
               "and order equal the plan's step 2" if equal else
               f"first difference: {first or f'{len(planned)} planned shards, {len(shown_plan)} previewed'}",
               "the preview JSON, plan.json step2.shards")
    timeout, minutes = check_limits(checks, limits, [[r[2] or 0 for r in s[1]] for s in shown_plan], policy)
    report.update({"record_commit": head, "table_sha256": between_state["table_sha256"], "limits": limits,
                   "cost_usd": plan["step2"]["cost_usd"]})
    if not checks.ok:
        return checks, report
    launch = {**values, "MG_SCAN_TIMEOUT": timeout, "MG_INSTANCE_MAX_MINUTES": minutes}
    report["accepted"] = between_state["accepted_over_limit"]
    report["commands"] = launch_block(launch, args.round2, work, "2")
    report["notes"] = [NO_MARKER_NOTE]
    state["step2"] = {"checked_at": now(), "round2": args.round2, "record_commit": head,
                      "limits": {"MG_SCAN_TIMEOUT": timeout, "MG_INSTANCE_MAX_MINUTES": minutes}}
    save_state(out, state)
    return checks, report


# ── after a step ─────────────────────────────────────────────────────────────

def after(args: argparse.Namespace) -> tuple[Checks, dict]:
    """A synced round of either step: report each shard, fail on anything but
    spot and the recorded commit."""
    checks, report = Checks(), {"commands": [], "accepted": [], "notes": []}
    out = args.out.absolute()
    if not check_out_location(checks, out):
        return checks, report
    out = out.resolve()
    state, problem = load_state(out)
    if state is not None:
        state["out"] = str(out)
    need = ("step1",) if args.step == "1" else ("step1", "between", "step2")
    if not same_values(checks, state, problem, out, {}, need):
        return checks, report
    assert state is not None
    commit = state["commit"]
    if args.step == "1":
        round_id = state["round1"]
        expected = [[u] for u in Path(state["step1"]["list"]).read_text().splitlines()]
    else:
        round_id = state["step2"]["round2"]
        plan = json.loads(Path(state["between"]["plan"]).read_text())
        expected = [[r["url"] for r in s["repos"]] for s in plan["step2"]["shards"] if s["repos"]]
    folder = (args.round_folder or ROOT / "Reports/scans" / round_id).resolve()
    if not checks.add("round_folder", folder.is_dir(), f"{folder} ({'present' if folder.is_dir() else 'missing'})",
                      str(folder)):
        return checks, report
    kinds, not_spot, engines, not_completed, missing = [], [], set(), [], []
    done_count = 0
    for k, urls in enumerate(expected, 1):
        shard = folder / f"shard-S{k}"
        launch = dict(gen._key_values(read_bytes_text(shard / "_LAUNCH"))) if (shard / "_LAUNCH").is_file() else None
        if launch is None:
            missing.append(f"S{k}")
            kinds.append(f"S{k}: no {'_LAUNCH' if shard.is_dir() else 'shard folder'}")
            not_completed += [f"{u.rsplit('/', 1)[-1][:-4]} (S{k}: not launched)" for u in urls]
            continue
        if launch.get("market") != "spot":
            not_spot.append(f"S{k} market={launch.get('market')}")
        engines.add(("_LAUNCH", launch.get("engine")))
        markers = [m for m in gen.TERMINAL_MARKERS if (shard / m).is_file()]
        reason = ""
        for marker in markers:
            try:
                message, _ = gen.terminal_marker_message(read_bytes_text(shard / marker), shard / marker)
            except ValueError:
                engines.add((marker, "invalid marker"))
                continue
            values = gen._key_values(message)
            engines.update((marker, v) for key, v in values if key in ("engine", "requested_engine")
                           and v != "unverified")
            reason = reason or dict(values).get("reason", "")
        done_count += markers == ["_DONE"]
        kinds.append(f"S{k}: " + ("+".join(markers) if markers else "no marker") + (f" reason={reason}" if reason
                                                                                      else ""))
        status_path = shard / "repo_status.json"
        if status_path.is_file():
            status = json.loads(read_bytes_text(status_path))
            engines.add(("repo_status.json", status.get("engine")))
            not_completed += [f"{row.get('name')} (S{k}: {row.get('status')})" for row in status.get("repos", [])
                              if row.get("status") != "SCANNED"]
        else:
            not_completed += [f"{u.rsplit('/', 1)[-1][:-4]} (S{k}: no status)" for u in urls]
    checks.add("all_spot", not not_spot, "every launch record says market=spot" if not not_spot else
               f"not spot: {not_spot}", "each shard's _LAUNCH")
    other = sorted((where, value) for where, value in engines if value != commit)
    checks.add("scanned_commit", not other, f"every launch record, status and marker engine is {commit}" if not other
               else f"other engines: {other[:6]}", "_LAUNCH, repo_status.json, the markers")
    report.update({"round": round_id, "folder": str(folder), "shards": len(expected), "done": done_count,
                   "done_of_shards": f"{done_count} _DONE of {len(expected)} shards", "kinds": kinds,
                   "not_launched": missing, "did_not_complete": not_completed})
    if checks.ok:
        state.setdefault("after", {})[args.step] = {"checked_at": now(), "folder": str(folder),
                                                    "done": done_count, "shards": len(expected)}
        save_state(out, state)
    return checks, report


# ── the command ──────────────────────────────────────────────────────────────

def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    sub = parser.add_subparsers(dest="subcommand", required=True)
    accept_help = ("the owner's recorded decision to plan REPO over the plan limit (REASON: his decision as recorded "
                   "in the campaign monitor; required, non-empty); repeat per repository; recorded in the state with "
                   "the planned seconds it accepted")
    one = sub.add_parser("step1", help="before step 1")
    one.add_argument("--commit", required=True, help="the full SHA both steps scan (MG_SCAN_BRANCH)")
    one.add_argument("--round1", required=True, help="step 1's round id")
    one.add_argument("--subnet-spread", required=True, choices=("0", "1"),
                     help="MG_SCAN_SUBNET_SPREAD, the same in both steps")
    one.add_argument("--round", type=Path, action="append", required=True, help="a round-1057 folder (repeat)")
    one.add_argument("--attempt", type=Path, required=True, help="the earlier full-round attempt's folder")
    one.add_argument("--box-timing", type=Path, action="append", required=True, help="a box TIMING.tsv (repeat, oldest first)")
    one.add_argument("--step1-list", type=Path, help="the list to launch (default: the regenerated one)")
    one.add_argument("--min-free-gib", type=float, default=10.0, help="free-disk floor for --out and the checkout")
    one.add_argument("--accept-over-limit", nargs=2, action="append", default=[], metavar=("REPO", "REASON"),
                     help=accept_help)
    two = sub.add_parser("between", help="after step 1, before step 2's table")
    two.add_argument("--commit")
    two.add_argument("--round1")
    two.add_argument("--round1-folder", type=Path, help="default: <checkout>/Reports/scans/<round1>")
    two.add_argument("--accept-over-limit", nargs=2, action="append", default=[], metavar=("REPO", "REASON"),
                     help=accept_help)
    two.add_argument("--acknowledge-excess", nargs=2, action="append", default=[], metavar=("REPO", "REASON"),
                     help="passed to the generator; recorded in the state")
    three = sub.add_parser("step2", help="before step 2, from R")
    three.add_argument("--round2", required=True, help="step 2's round id")
    three.add_argument("--commit")
    three.add_argument("--round1")
    four = sub.add_parser("after", help="after a step's round is synced")
    four.add_argument("--step", required=True, choices=("1", "2"))
    four.add_argument("--round-folder", type=Path, help="default: <checkout>/Reports/scans/<the step's round id>")
    for each in (one, two, three, four):
        each.add_argument("--out", type=Path, required=True,
                          help="the output folder (state, scratch, reports); never under /tmp")
        each.add_argument("--json", type=Path, help="write the report here too")
    args = parser.parse_args()
    for options in (getattr(args, "accept_over_limit", []), getattr(args, "acknowledge_excess", [])):
        repos = [repo for repo, _ in options]
        if len(set(repos)) != len(repos) or any(not reason.strip() for _, reason in options):
            parser.error("each REPO once, with a non-empty REASON")
    checks, report = {"step1": step1, "between": between, "step2": step2, "after": after}[args.subcommand](args)
    commands = report.pop("commands") if checks.ok else []
    accepted = report.pop("accepted") if checks.ok else []
    notes = report.pop("notes")
    out = args.out.absolute()
    result = {"schema_version": REPORT_SCHEMA, "subcommand": args.subcommand, "ok": checks.ok, "checkout": str(ROOT),
              "head": git("rev-parse", "HEAD").stdout.strip(), "python": sys.executable,
              "state_file": str(state_path(out)), "checks": checks.items, "report": report,
              "accepted_over_limit": accepted, "notes": notes, "commands_not_run": commands}
    text = json.dumps(result, indent=2) + "\n"
    if out.is_dir() and checks.passed("out_location"):
        (out / f"check_{args.subcommand}.json").write_text(text)
    if args.json:
        args.json.write_text(text)
    for item in checks.items:
        print(f"{item['result'].upper():4} {item['check']}: {item['detail']}")
    for key, value in report.items():
        if key in ("shards", "summary") or value in (None, [], {}):
            continue
        if isinstance(value, list) and all(isinstance(v, str) for v in value):
            for entry in value:
                print(f"REPORT {key}: {entry}")
        else:
            print(f"REPORT {key}: {json.dumps(value)}")
    for line in report.get("summary", []):
        print(f"REPORT generator {line}")
    passed = sum(i["result"] == "pass" for i in checks.items)
    if not checks.ok:
        print(f"FAIL {args.subcommand}: {passed} of {len(checks.items)} checks passed; state {state_path(out)}")
        for item in checks.items:
            if item["result"] != "pass":
                print(f"{item['result'].upper()} {item['check']}: {item['detail']}")
        print(f"NOTHING MAY BE LAUNCHED on this result: the {args.subcommand} commands are withheld until every check "
              "passes.")
        for item in checks.failed():
            print(f"FAIL {item['check']}: {item['detail']}", file=sys.stderr)
        return 2
    for item in accepted:
        print(f"ACCEPTED over the plan limit: {item['repo']} planned {item['uncapped_seconds']} s (weight "
              f"{item['weight_seconds']} s, {item['time_class']}): {item['reason']} (recorded {item['accepted_at']})")
    for note in notes:
        print(f"NOTE {note}")
    for line in commands:
        print(f"COMMAND {line}")
    print(f"PASS {args.subcommand}: {passed} of {len(checks.items)} checks passed; state {state_path(out)}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
