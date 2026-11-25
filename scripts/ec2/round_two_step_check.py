#!/usr/bin/env python3
"""Local checks for the two-step round (round 1058): step 1, between the
steps, and step 2.

No AWS call, no network, no git fetch, and nothing written in the checkout:
the checker reads the checkout it lives in (its own launcher, generator and
policy), runs the weight generator into a scratch folder under --out, runs the
launcher only as a split preview (MG_PRINT_SPLIT, which exits before any AWS
call, with AWS configuration pointed at /dev/null), and prints the launch
command of the step as text, marked NOT RUN. It never runs it.

  step1    before step 1: the checkout is at --commit, clean, and the commit is
           on origin/main as of the local refs; the inputs reproduce the
           checkout's table byte for byte (review condition L1); the output
           folder and free disk; the step-1 list (exact corpus URLs, at most
           the policy's cap); the launcher's MG_REPOS_FILE preview puts one
           repository on each shard in file order with no null estimate; the
           limits are the plan's.
  between  after step 1, before step 2's table: every step-1 shard holds one
           terminal marker of its own launch and its own status, on the stated
           commit (review condition L2; a shard that fails is named with what
           the launcher's MG_ONLY_SHARDS recovery would need); the inputs are
           unchanged since step 1; the regeneration with the step-1 folder;
           and the items of review condition L3, of which a repository with
           no completed time planned over the plan limit is a failure unless
           accepted with --accept-over-limit REPO REASON (recorded).
  step2    before step 2: the checkout is the commit R holding the
           regenerated table, its only difference from --commit is the table
           and its comments, and the launcher's full preview equals the
           regenerated plan's step-2 shards exactly; the instance limit comes
           from the plan and MG_SCAN_BRANCH is step 1's commit (review
           condition L4).

Exit 0 only when every check of the step passes; exit 2 with one line per
failed check on stderr otherwise. --json writes the report; a copy is always
kept under --out. The state file --out/round_two_step_state.json holds the
round id, the commit, the inputs and the table SHA-256s, so a new shell
cannot silently use other values: a value given again must equal it.
"""

from __future__ import annotations

import argparse
import hashlib
import json
import os
import re
import shlex
import shutil
import subprocess
import sys
import time
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
LAUNCHER = ROOT / "scripts/ec2/open_ec2_active_findings_scan.sh"
GENERATOR = ROOT / "scripts/ec2/generate_active_findings_weights.py"
POLICY = ROOT / "scripts/ec2/measured_weights_policy.json"
LAUNCHER_PATH = "scripts/ec2/open_ec2_active_findings_scan.sh"
sys.dont_write_bytecode = True  # nothing written in the checkout it reads
sys.path.insert(0, str(ROOT / "scripts/ec2"))

import generate_active_findings_weights as gen  # noqa: E402  (this checkout's own generator)

STATE_SCHEMA = "metricguard.round_two_step_state.v1"
REPORT_SCHEMA = "metricguard.round_two_step_check.v1"
# The launcher's round-name rule (open_ec2_active_findings_scan.sh) and the
# length its user-data budget is sized for ("40-character rounds").
ROUND_ID = re.compile(r"[A-Za-z0-9][A-Za-z0-9._-]*")
ROUND_ID_MAX = 40
SHA = re.compile(r"[0-9a-f]{40}")
# Every launcher knob the two steps leave at its default (the reviewed
# template's UNSET list): a stray value in the operator's shell must not change
# a preview or a launch.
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


def sha256(data: bytes) -> str:
    return hashlib.sha256(data).hexdigest()


def file_sha(path: Path) -> str:
    return sha256(path.read_bytes())


class Checks:
    """Ordered checks: pass, fail or skip (not run because an earlier check failed)."""

    def __init__(self) -> None:
        self.items: list[dict] = []

    def add(self, check: str, ok: bool, detail: str, reads: str = "") -> bool:
        self.items.append({"check": check, "result": "pass" if ok else "fail", "detail": detail, "reads": reads})
        return ok

    def skip(self, check: str, detail: str, reads: str = "") -> None:
        self.items.append({"check": check, "result": "skip", "detail": detail, "reads": reads})

    @property
    def ok(self) -> bool:
        return all(item["result"] == "pass" for item in self.items)

    def failed(self) -> list[dict]:
        return [item for item in self.items if item["result"] == "fail"]


def git(*args: str) -> subprocess.CompletedProcess:
    # GIT_OPTIONAL_LOCKS=0: `git status` does not refresh the index (read-only).
    return subprocess.run(["git", "-C", str(ROOT), *args], capture_output=True, text=True, timeout=120,
                          check=False, env={**os.environ, "GIT_OPTIONAL_LOCKS": "0"})


def launcher_env(values: dict[str, str]) -> dict[str, str]:
    env = {k: v for k, v in os.environ.items() if k not in UNSET}
    # The preview exits before any AWS call; without configuration any
    # accidental call has no credentials either.
    env.update({"AWS_CONFIG_FILE": "/dev/null", "AWS_SHARED_CREDENTIALS_FILE": "/dev/null",
                "AWS_EC2_METADATA_DISABLED": "true", "PYTHONDONTWRITEBYTECODE": "1", **values})
    return env


def command_text(values: dict[str, str], round_id: str, note: str) -> str:
    unset = " ".join(f"-u {name}" for name in UNSET if name not in values)
    assigned = " ".join(f"{k}={shlex.quote(v)}" for k, v in values.items())
    return (f"cd {shlex.quote(str(ROOT))} && env {unset} {assigned} "
            f"bash {shlex.quote(str(LAUNCHER))} {shlex.quote(round_id)}   # NOT RUN: {note}")


# ── state ────────────────────────────────────────────────────────────────────

def state_path(out: Path) -> Path:
    return out / "round_two_step_state.json"


def load_state(out: Path) -> dict | None:
    path = state_path(out)
    return json.loads(path.read_text()) if path.is_file() else None


def save_state(out: Path, state: dict) -> None:
    path = state_path(out)
    tmp = path.with_suffix(".tmp")
    tmp.write_text(json.dumps(state, indent=2, sort_keys=True) + "\n")
    tmp.replace(path)


def same_values(checks: Checks, state: dict | None, given: dict[str, object], need: tuple[str, ...]) -> bool:
    """The state file decides; a value given again must equal it."""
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
                      f"{state['subnet_spread']} (from {state_path(Path(state['out']))})", "the state file")


# ── shared checks ────────────────────────────────────────────────────────────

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


def check_on_origin(checks: Checks, commit: str) -> bool:
    """The instances fetch the commit from origin: it must be on origin/main as
    of the local refs (no fetch here; the refs' date is shown)."""
    ref = git("rev-parse", "--verify", "--quiet", "refs/remotes/origin/main^{commit}").stdout.strip()
    on_main = bool(ref) and git("merge-base", "--is-ancestor", commit, ref).returncode == 0
    when = git("log", "-1", "--format=%ci", ref).stdout.strip() if ref else ""
    return checks.add("commit_on_origin_main", on_main,
                      f"origin/main {ref or 'missing'} ({when}) as of the local refs, no fetch: "
                      + ("contains the commit" if on_main else "does NOT contain the commit"),
                      "git merge-base --is-ancestor <commit> refs/remotes/origin/main")


def free_gib(path: Path) -> float:
    return shutil.disk_usage(path).free / 2**30


def run_generator(out: Path, inputs: dict, extra: list[str]) -> subprocess.CompletedProcess:
    """The checkout's generator on a scratch copy of the checkout's launcher."""
    out.mkdir(parents=True, exist_ok=True)
    for name in ("launcher.sh", "weights.json", "measured_times.tsv", "plan.json", "step1_repos.txt"):
        (out / name).unlink(missing_ok=True)
    shutil.copyfile(LAUNCHER, out / "launcher.sh")
    command = [sys.executable, "-B", str(GENERATOR), "--launcher", str(out / "launcher.sh"),
               "--measured-policy", str(POLICY),
               *(arg for path in inputs["rounds"] for arg in ("--round", path)),
               "--attempt", inputs["attempt"],
               *(arg for path in inputs["box_timing"] for arg in ("--box-timing", path)),
               "--manifest", str(out / "weights.json"), "--times-tsv", str(out / "measured_times.tsv"),
               "--plan-json", str(out / "plan.json"), "--write-launcher", *extra]
    done = subprocess.run(command, cwd=ROOT, capture_output=True, text=True, timeout=1800, check=False,
                          env={**os.environ, "PYTHONDONTWRITEBYTECODE": "1"})
    (out / "generator_command.txt").write_text(shlex.join(command) + "\n")
    (out / "generator_stdout.txt").write_text(done.stdout)
    (out / "generator_stderr.txt").write_text(done.stderr)
    return done


def excess_items(stderr: str) -> list[str]:
    """The generator's excess refusal, repository by repository, with the
    acknowledgment each would need."""
    return [f"{repo}: newer {newer} s against attempt {old} s; investigate, and only on a decision add "
            f'--acknowledge-excess {repo} "<reason>"'
            for repo, newer, old in re.findall(r"(\S+) newer (\d+) s \(.*?\) against attempt (\d+) s", stderr)]


def run_preview(out: Path, round_id: str, values: dict[str, str]) -> tuple[subprocess.CompletedProcess, dict | None]:
    preview = out / "preview.json"
    preview.unlink(missing_ok=True)
    env = launcher_env({**values, "MG_PRINT_SPLIT": "1", "MG_PRINT_SPLIT_JSON": str(preview)})
    done = subprocess.run(["bash", str(LAUNCHER), round_id], cwd=ROOT, env=env, capture_output=True, text=True,
                          timeout=900, check=False)
    (out / "preview_stdout.txt").write_text(done.stdout + done.stderr)
    return done, json.loads(preview.read_text()) if preview.is_file() else None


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
        problems.append(f"MG_SCAN_TIMEOUT {timeout} is not the policy's {policy['scan_timeout_seconds']} and the "
                        "owner's 14400")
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


# ── step 1 ───────────────────────────────────────────────────────────────────

def step1(args: argparse.Namespace) -> tuple[Checks, dict, list[str]]:
    checks, report, commands = Checks(), {}, []
    out = args.out.resolve()
    inputs = {"rounds": [str(p.resolve()) for p in args.round], "attempt": str(args.attempt.resolve()),
              "box_timing": [str(p.resolve()) for p in args.box_timing]}
    state = load_state(out) if out.is_dir() else None
    if state is not None:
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
        (out / "step1").mkdir(parents=True, exist_ok=True)
        probe = out / "step1" / ".write-probe"
        probe.write_text("x")
        probe.unlink()
        checks.add("output_folders", True, f"{out} and {out / 'step1'} exist and are writable", "the file system")
    except OSError as exc:
        checks.add("output_folders", False, f"{out}: {exc}", "the file system")
        return checks, report, commands
    free = {str(p): round(free_gib(p), 1) for p in (out, ROOT)}
    checks.add("free_disk", all(v >= args.min_free_gib for v in free.values()),
               f"free GiB {free}, floor {args.min_free_gib}", "shutil.disk_usage")
    missing = [p for p in (*inputs["rounds"], inputs["attempt"]) if not Path(p).is_dir()] + [
        p for p in inputs["box_timing"] if not Path(p).is_file()]
    if not checks.add("inputs_exist", not missing and bool(inputs["box_timing"]),
                      f"missing: {missing}" if missing else
                      f"{len(inputs['rounds'])} round-1057 folders, the attempt, {len(inputs['box_timing'])} box file(s)",
                      "--round, --attempt, --box-timing"):
        return checks, report, commands
    policy = json.loads(POLICY.read_text())
    regen = out / "step1"
    done = run_generator(regen, inputs, ["--step1-repos", str(regen / "step1_repos.txt")])
    if not checks.add("regenerate", done.returncode == 0,
                      "the generator ran into " + str(regen) if done.returncode == 0 else
                      " ".join(done.stderr.strip().splitlines()[-1:]) + "".join(
                          f"; {item}" for item in excess_items(done.stderr)),
                      "the checkout's generator, policy and launcher; the inputs"):
        return checks, report, commands
    manifest = json.loads((regen / "weights.json").read_text())
    plan = json.loads((regen / "plan.json").read_text())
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
    if problems:
        checks.skip("preview", "not run: the step-1 list failed its format check")
        return checks, report, commands
    urls = data.decode().split("\n")[:-1]
    values = {"MG_REPOS_FILE": str(listed), "MG_NUM_SHARDS": str(len(urls)), "MG_SCAN_BRANCH": args.commit,
              "MG_SCAN_TIMEOUT": str(plan["step1"]["limits"]["MG_SCAN_TIMEOUT"]),
              "MG_INSTANCE_MAX_MINUTES": str(plan["step1"]["limits"]["MG_INSTANCE_MAX_MINUTES"]),
              "MG_SCAN_SUBNET_SPREAD": args.subnet_spread}
    shown, preview = run_preview(regen, args.round1, values)
    banner = f">>> MG_REPOS_FILE override: {len(urls)} repos across {len(urls)} shards"
    if not checks.add("preview", shown.returncode == 0 and banner in shown.stdout and preview is not None,
                      f"rc {shown.returncode}; " + (banner if banner in shown.stdout else "no MG_REPOS_FILE banner"),
                      "the launcher, MG_PRINT_SPLIT"):
        return checks, report, commands
    placed = [[r["url"] for r in s["repos"]] for s in preview["shards"]]
    names = [s["shard"] for s in preview["shards"]]
    checks.add("preview_one_per_shard", placed == [[u] for u in urls] and names == [f"S{k}" for k in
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
                  "planned_over_plan_limit": [(r["name"], r["weight_seconds"]) for r in plan["step1"]["repos"]
                                              if r["weight_seconds"] > policy["plan_limit_seconds"]],
                  "never_reached_left_unmeasured": plan["step1"]["never_reached_left_unmeasured"]},
        "summary": [line for line in done.stdout.splitlines() if line.startswith("# ")],
    })
    launch = {**values, "MG_SCAN_TIMEOUT": timeout, "MG_INSTANCE_MAX_MINUTES": minutes}
    commands += [command_text({**launch, "MG_VALIDATE_USER_DATA_ONLY": "1",
                               "MG_USER_DATA_REPORT": str(regen / "user_data.tsv")}, args.round1,
                              "render, no AWS; then read its report"),
                 command_text(launch, args.round1, "step 1, the launch; only on the owner's word")]
    if checks.ok:
        state = state or {"schema_version": STATE_SCHEMA, "round1": args.round1, "commit": args.commit,
                          "subnet_spread": args.subnet_spread, "inputs": inputs, "out": str(out),
                          "checkout": str(ROOT)}
        state["step1"] = {
            "checked_at": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()), "list": str(listed),
            "list_sha256": sha256(data), "list_count": len(urls), "manifest": str(regen / "weights.json"),
            "manifest_sha256": file_sha(regen / "weights.json"), "plan": str(regen / "plan.json"),
            "plan_sha256": file_sha(regen / "plan.json"), "table_sha256": manifest["weights_sha256"],
            "launcher_sha256": file_sha(LAUNCHER), "limits": {"MG_SCAN_TIMEOUT": timeout,
                                                             "MG_INSTANCE_MAX_MINUTES": minutes},
            "inputs_digest": input_digests(manifest)}
        save_state(out, state)
    return checks, report, commands


def input_digests(manifest: dict) -> dict:
    """The digests that prove what a table was made from (generator N12)."""
    inputs = manifest["inputs"]
    return {"policy": inputs["policy_sha256"], "box_timing": [b["sha256"] for b in inputs["box_timing"]],
            "rounds": [r["sha256"] for r in inputs["files_read"]["rounds"]],
            "attempt": inputs["files_read"]["attempt"]["sha256"],
            "launcher_without_weight_table": inputs["launcher_without_weight_table_sha256"]}


# ── between the steps ────────────────────────────────────────────────────────

def recovery_values(state: dict) -> str:
    return (f"MG_REPOS_FILE={shlex.quote(state['step1']['list'])} MG_NUM_SHARDS={state['step1']['list_count']} "
            f"MG_SCAN_BRANCH={state['commit']} MG_SCAN_TIMEOUT={state['step1']['limits']['MG_SCAN_TIMEOUT']} "
            f"MG_INSTANCE_MAX_MINUTES={state['step1']['limits']['MG_INSTANCE_MAX_MINUTES']} "
            f"MG_SCAN_SUBNET_SPREAD={state['subnet_spread']}")


def read_shard(folder: Path, k: int, url: str, state: dict) -> dict:
    """One step-1 shard folder against its launch: what holds, and what the
    launcher's MG_ONLY_SHARDS recovery would need when something does not."""
    commit, round1 = state["commit"], state["round1"]
    shard_map = sha256(f"{url}\n".encode())
    result: dict = {"shard": f"S{k}", "url": url, "problems": [], "engines": [], "recovery": None}
    decision = "a decision for the owner, recorded in the monitor (the launcher's recovery refuses it too)"
    if not folder.is_dir() or not (folder / "_LAUNCH").is_file():
        result["problems"].append("no _LAUNCH")
        result["recovery"] = (f"S{k}: no {'_LAUNCH' if folder.is_dir() else 'shard folder'}: the launch never wrote "
                              "its record, or the sync missed it; MG_ONLY_SHARDS recovery requires an authoritative "
                              f"_LAUNCH: sync again, or {decision}")
        return result
    launch_text = (folder / "_LAUNCH").read_text()
    launch = dict(gen._key_values(launch_text))
    result["engines"].append(("_LAUNCH", launch.get("engine")))
    # market=spot: the owner's all-spot rule, as the launch recorded it.
    wanted = {"round": round1, "shard": f"S{k}", "expected": "1", "engine": commit, "map": shard_map,
              "market": "spot"}
    wrong = [f"{key}={launch.get(key)!r} (expected {value})" for key, value in wanted.items() if launch.get(key) != value]
    if not launch_text.startswith("LAUNCH ") or wrong or not gen.ATTEMPT_TIME.fullmatch(launch.get("attempt", "")):
        result["problems"].append("_LAUNCH is not this launch's: " + ", ".join(
            wrong or [f"attempt {launch.get('attempt')!r} not in the launcher's <UTC>-<pid> form"]))
    markers = [name for name in gen.TERMINAL_MARKERS if (folder / name).is_file()]
    result["markers"] = markers
    if len(markers) != 1:
        result["problems"].append(f"terminal markers {markers}, not exactly one")
        result["recovery"] = (f"S{k}: " + ("no terminal marker: still running (check its instance, AWS-side) or it "
                                           "ended without one (a spot notice before the monitor, a boot failure)"
                                           if not markers else f"{markers}") +
                              f"; MG_ONLY_SHARDS recovery needs exactly one of _FAILED, _UPLOAD_FAILED or "
                              f"_SPOT_INTERRUPTED and no _DONE: {decision}")
        return result
    marker = markers[0]
    try:
        message, _ = gen.terminal_marker_message((folder / marker).read_text(), folder / marker)
    except ValueError as exc:
        result["problems"].append(str(exc))
        result["recovery"] = f"S{k}: {marker} is not a valid marker: {decision}"
        return result
    result["message"] = message.strip()
    values = gen._key_values(message)
    result["engines"] += [(marker, v) for key, v in values if key in ("engine", "requested_engine") and v != "unverified"]
    attempt = launch.get("attempt", "")
    if not gen.marker_names_launch(message, attempt, launch.get("engine", ""), launch.get("map", "")):
        result["problems"].append(f"{marker} does not name this launch (attempt {attempt}, engine "
                                  f"{launch.get('engine')}, map {launch.get('map')})")
        result["recovery"] = f"S{k}: {marker} belongs to another launch: {decision}"
        return result
    status_path = folder / "repo_status.json"
    if not status_path.is_file():
        reason = dict(values).get("reason", "?")
        result["problems"].append(f"{marker} (reason={reason}) without repo_status.json")
        result["recovery"] = (
            f"S{k}: {marker} reason={reason} and no status: the shard never ran. Recover it: "
            f"MG_ONLY_SHARDS={k} {recovery_values(state)} bash {LAUNCHER} {round1} (its _LAUNCH and {marker} name "
            f"this launch; the launcher also requires no live instance of attempt {attempt}, an AWS-side check); "
            "then sync and run between again" if marker != "_DONE" else f"S{k}: _DONE without a status: {decision}")
        return result
    status = json.loads(status_path.read_text())
    result["engines"].append(("repo_status.json", status.get("engine")))
    rows = status.get("repos") if isinstance(status.get("repos"), list) else []
    mismatch = [key for key in ("round", "engine", "attempt", "shard") if status.get(key) != launch.get(key)]
    if status.get("schema_version") != gen.REPO_STATUS_SCHEMA or mismatch or [r.get("url") for r in rows] != [url]:
        result["problems"].append(f"repo_status.json is not this shard's own ({mismatch or 'its repositories'})")
        result["recovery"] = f"S{k}: repo_status.json does not match _LAUNCH: {decision}"
    return result


def between(args: argparse.Namespace) -> tuple[Checks, dict, list[str]]:
    checks, report, commands = Checks(), {}, []
    out = args.out.resolve()
    state = load_state(out)
    if state is not None:
        state["out"] = str(out)
    if not same_values(checks, state, {"round1": args.round1, "commit": args.commit}, ("step1",)):
        return checks, report, commands
    assert state is not None
    commit, round1 = state["commit"], state["round1"]
    check_head(checks, commit)
    check_clean(checks)
    listed = Path(state["step1"]["list"])
    data = listed.read_bytes() if listed.is_file() else b""
    if not checks.add("step1_list_unchanged", sha256(data) == state["step1"]["list_sha256"],
                      f"{listed}: SHA-256 {sha256(data)[:16]}..., recorded {state['step1']['list_sha256'][:16]}...",
                      str(listed)):
        return checks, report, commands
    urls = data.decode().split("\n")[:-1]
    folder = (args.round1_folder or ROOT / "Reports/scans" / round1).resolve()
    corpus = folder / "_corpus.txt"
    checks.add("round_folder", folder.is_dir() and corpus.is_file() and corpus.read_bytes() == data,
               f"{folder}: " + ("its _corpus.txt is the step-1 list" if corpus.is_file() and corpus.read_bytes() == data
                                else "missing, or its _corpus.txt is not the step-1 list"), str(folder))
    extra = sorted(p.name for p in folder.glob("shard-S*") if p.is_dir()
                   and p.name not in {f"shard-S{k}" for k in range(1, len(urls) + 1)}) if folder.is_dir() else []
    shards = [read_shard(folder / f"shard-S{k}", k, url, state) for k, url in enumerate(urls, 1)]
    by_kind = {
        "shard_folders": [s for s in shards if "no _LAUNCH" in s["problems"]],
        "one_marker_each": [s for s in shards if any("terminal markers" in p for p in s["problems"])],
        "launch_records": [s for s in shards if any(p.startswith("_LAUNCH is not") for p in s["problems"])],
        "markers_of_launch": [s for s in shards if any("does not name this launch" in p or "invalid versioned" in p
                                                       for p in s["problems"])],
        "own_status": [s for s in shards if any("repo_status.json" in p for p in s["problems"])],
    }
    details = {
        "shard_folders": f"{len(urls)} shard folders with _LAUNCH" + (f"; unexpected folders {extra}" if extra else ""),
        "one_marker_each": "exactly one terminal marker in every shard",
        "launch_records": f"every _LAUNCH names {round1}, its shard, expected=1, engine {commit}, the map of its URL "
                          "and market=spot",
        "markers_of_launch": "every marker names its launch's attempt, engine and map (the recovery's rule)",
        "own_status": "every shard holds its own repo_status.json (round, engine, attempt, shard, URL)",
    }
    for check, bad in by_kind.items():
        checks.add(check, not bad and not (check == "shard_folders" and extra),
                   "; ".join(f"{s['shard']}: {', '.join(s['problems'])}" for s in bad) or details[check],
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
        return checks, report, commands
    regen = out / "between"
    extra_args = ["--partial-round", str(folder), "--partial-round-engine", commit]
    for repo, reason in args.acknowledge_excess:
        extra_args += ["--acknowledge-excess", repo, reason]
    done = run_generator(regen, state["inputs"], extra_args)
    if not checks.add("regenerate", done.returncode == 0,
                      f"the generator read {folder} into {regen}" if done.returncode == 0 else
                      " ".join(done.stderr.strip().splitlines()[-1:])[:600] + "".join(
                          f"; {item}" for item in excess_items(done.stderr)),
                      "the checkout's generator, the inputs, the step-1 folder"):
        report["excess_needing_acknowledgment"] = excess_items(done.stderr)
        return checks, report, commands
    manifest = json.loads((regen / "weights.json").read_text())
    plan = json.loads((regen / "plan.json").read_text())
    now, then = input_digests(manifest), state["step1"]["inputs_digest"]
    checks.add("inputs_unchanged", now == then,
               "the policy, box, round-1057 and attempt files read, and the launcher outside its table, hash as at "
               "step 1" if now == then else f"changed since step 1: {sorted(k for k in now if now[k] != then.get(k))}",
               "the regenerated manifest's inputs.files_read against the state")
    before = json.loads(Path(state["step1"]["manifest"]).read_text())
    over = {r["repo"]: r for r in manifest["repos"] if r["repo"] in manifest["no_completed_time_planned_over_limit"]}
    accepted = dict(args.accept_over_limit)
    stray = sorted(set(accepted) - set(over))
    open_items = [f"{name} planned {row['uncapped_seconds']} s ({row['weight_basis']}; flags "
                  f"{','.join(row['flags'])})" for name, row in over.items() if name not in accepted]
    checks.add("no_completed_time_over_limit", not open_items and not stray,
               ("a decision for the owner, cleared only by --accept-over-limit REPO REASON: " + "; ".join(open_items)
                if open_items else "") + (f"; accepted but not in the list: {stray}" if stray else "") or
               ("none" if not over else "accepted with a recorded reason: " + "; ".join(
                   f"{name}: {reason}" for name, reason in accepted.items())),
               "the regenerated manifest's no_completed_time_planned_over_limit")
    report.update(l3_items(before, manifest, plan, accepted))
    report["summary"] = [line for line in done.stdout.splitlines() if line.startswith("# ")]
    commands += [
        f"cp {shlex.quote(str(regen / 'launcher.sh'))} {shlex.quote(str(LAUNCHER))}   # NOT RUN: step 2's table "
        "(the same bytes the generator's --write-launcher writes), then record R:",
        f"git -C {shlex.quote(str(ROOT))} switch -c round1058-table-{commit[:9]} && git -C {shlex.quote(str(ROOT))} "
        f"commit -am 'Round 1058 step-2 table from {round1}'   # NOT RUN: the coordinator's commit R",
        f"python3 {shlex.quote(str(Path(__file__).resolve()))} step2 --out {shlex.quote(str(out))} "
        "--round2 <round id>   # then step 2's checks, from R"]
    if checks.ok:
        state["between"] = {
            "checked_at": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()), "round1_folder": str(folder),
            "accepted_over_limit": [{"repo": r, "reason": why} for r, why in accepted.items()],
            "acknowledge_excess": [{"repo": r, "reason": why} for r, why in args.acknowledge_excess],
            "launcher": str(regen / "launcher.sh"), "launcher_sha256": file_sha(regen / "launcher.sh"),
            "table_sha256": manifest["weights_sha256"], "manifest": str(regen / "weights.json"),
            "manifest_sha256": file_sha(regen / "weights.json"), "plan": str(regen / "plan.json"),
            "plan_sha256": file_sha(regen / "plan.json"), "limits": plan["step2"]["limits"]}
        save_state(out, state)
    return checks, report, commands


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
        "ratios_fell": fell,
        "no_completed_time_planned_over_limit": [
            {"repo": r["repo"], "planned_seconds": r["uncapped_seconds"], "weight_seconds": r["weight_seconds"],
             "accepted": accepted.get(r["repo"])} for r in rows
            if r["repo"] in after["no_completed_time_planned_over_limit"]],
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
    lines = text.splitlines()
    start = lines.index("REPO_WEIGHTS_SEC=(") + 1
    end = next(i for i in range(start, len(lines)) if lines[i] == ")")
    return range(start + 1, end + 1)


def diff_classes(diff: str, old_table: range, new_table: range) -> tuple[list[str], dict[str, int]]:
    """Changed lines of a -U0 unified diff of the launcher: comment lines
    anywhere, and numeric rows inside the weight table of their side, are
    allowed; every other changed line is returned."""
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
        number, table = (new_line, new_table) if side == "+" else (old_line, old_table)
        if COMMENT_LINE.fullmatch(body):
            counts["comment"] += 1
        elif NUMERIC_ROW.fullmatch(body) and number in table:
            counts["table_row"] += 1
        else:
            other.append(line)
        if side == "+":
            new_line += 1
        else:
            old_line += 1
    return other, counts


def step2(args: argparse.Namespace) -> tuple[Checks, dict, list[str]]:
    checks, report, commands = Checks(), {}, []
    out = args.out.resolve()
    state = load_state(out)
    if state is not None:
        state["out"] = str(out)
    if not same_values(checks, state, {"round1": args.round1, "commit": args.commit}, ("step1", "between")):
        return checks, report, commands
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
        old_table = table_lines(git("show", f"{commit}:{LAUNCHER_PATH}").stdout)
        new_table = table_lines(git("show", f"HEAD:{LAUNCHER_PATH}").stdout)
    except (ValueError, StopIteration):
        old_table = new_table = range(0)
    other, counts = diff_classes(diff, old_table, new_table)
    checks.add("diff_classes", names in ([], [LAUNCHER_PATH]) and not other,
               (f"paths {names}; " if names not in ([], [LAUNCHER_PATH]) else "") +
               (f"{len(other)} other lines, first: {other[0][:120]!r}" if other else
                f"{counts['comment']} comment lines and {counts['table_row']} table rows in {LAUNCHER_PATH} only"),
               f"git diff {commit[:9]} HEAD")
    between_state = state["between"]
    plan_path = Path(between_state["plan"])
    regenerated = file_sha(LAUNCHER) == between_state["launcher_sha256"]
    checks.add("table_is_regenerated", regenerated,
               f"{LAUNCHER_PATH} {'equals' if regenerated else 'DIFFERS FROM'} the launcher regenerated between the "
               f"steps (table SHA-256 {between_state['table_sha256']})", f"{LAUNCHER_PATH}, the state")
    plan_ok = plan_path.is_file() and file_sha(plan_path) == between_state["plan_sha256"]
    if not checks.add("plan_unchanged", plan_ok, f"{plan_path} hashes as recorded between the steps",
                      str(plan_path)):
        return checks, report, commands
    plan = json.loads(plan_path.read_text())
    limits = plan["step2"]["limits"]
    values = {"MG_SCAN_BRANCH": commit, "MG_SCAN_TIMEOUT": str(limits["MG_SCAN_TIMEOUT"]),
              "MG_INSTANCE_MAX_MINUTES": str(limits["MG_INSTANCE_MAX_MINUTES"]),
              "MG_SCAN_SUBNET_SPREAD": state["subnet_spread"]}
    work = out / "step2"
    work.mkdir(parents=True, exist_ok=True)
    shown, preview = run_preview(work, args.round2, values)
    if not checks.add("preview", shown.returncode == 0 and preview is not None,
                      f"rc {shown.returncode}: the launcher's full split preview", "the launcher, MG_PRINT_SPLIT"):
        return checks, report, commands
    planned = [(s["shard"], [(r["name"], r["url"], r["weight_seconds"]) for r in s["repos"]], s["planned_seconds"])
               for s in plan["step2"]["shards"] if s["repos"]]
    shown_plan = [(int(s["shard"][1:]), [(r["name"], r["url"], r["estimate_seconds"]) for r in s["repos"]],
                   s["planned_seconds"]) for s in preview["shards"]]
    first = next((f"S{a[0]}: plan {a[1][:2]}... {a[2]} s, preview {b[1][:2]}... {b[2]} s"
                  for a, b in zip(planned, shown_plan, strict=False) if a != b), None)
    equal = planned == shown_plan
    checks.add("preview_equals_plan", equal,
               f"{len(shown_plan)} shards, {sum(len(s[1]) for s in shown_plan)} repositories: names, URLs, seconds "
               "and order equal the plan's step 2" if equal else
               f"first difference: {first or f'{len(planned)} planned shards, {len(shown_plan)} previewed'}",
               "the preview JSON, plan.json step2.shards")
    policy = json.loads(POLICY.read_text())
    timeout, minutes = check_limits(checks, limits, [[r[2] or 0 for r in s[1]] for s in shown_plan], policy)
    folder = Path(between_state["round1_folder"])
    launched = sorted({dict(gen._key_values(p.read_text())).get("engine") for p in folder.glob("shard-S*/_LAUNCH")})
    checks.add("engine_same_as_step1", launched == [commit],
               f"MG_SCAN_BRANCH {commit}; step 1's launch records name {launched}",
               "the state, the step-1 folder's _LAUNCH files")
    report.update({"record_commit": head, "table_sha256": between_state["table_sha256"], "limits": limits,
                   "cost_usd": plan["step2"]["cost_usd"]})
    launch = {**values, "MG_SCAN_TIMEOUT": timeout, "MG_INSTANCE_MAX_MINUTES": minutes}
    commands += [command_text({**launch, "MG_VALIDATE_USER_DATA_ONLY": "1",
                               "MG_USER_DATA_REPORT": str(work / "user_data.tsv")}, args.round2,
                              "render, no AWS; the 15,000-byte user-data budget applies"),
                 command_text(launch, args.round2, "step 2, the launch; only on the owner's word")]
    if checks.ok:
        state["step2"] = {"checked_at": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()), "round2": args.round2,
                          "record_commit": head, "limits": {"MG_SCAN_TIMEOUT": timeout,
                                                            "MG_INSTANCE_MAX_MINUTES": minutes}}
        save_state(out, state)
    return checks, report, commands


# ── the command ──────────────────────────────────────────────────────────────

def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    sub = parser.add_subparsers(dest="step", required=True)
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
    two = sub.add_parser("between", help="after step 1, before step 2's table")
    two.add_argument("--commit")
    two.add_argument("--round1")
    two.add_argument("--round1-folder", type=Path, help="default: <checkout>/Reports/scans/<round1>")
    two.add_argument("--accept-over-limit", nargs=2, action="append", default=[], metavar=("REPO", "REASON"),
                     help="the owner's recorded decision for a repository with no completed time planned over the "
                          "plan limit (REASON: the monitor entry); recorded in the state")
    two.add_argument("--acknowledge-excess", nargs=2, action="append", default=[], metavar=("REPO", "REASON"),
                     help="passed to the generator; recorded in the state")
    three = sub.add_parser("step2", help="before step 2, from R")
    three.add_argument("--round2", required=True, help="step 2's round id")
    three.add_argument("--commit")
    three.add_argument("--round1")
    for each in (one, two, three):
        each.add_argument("--out", type=Path, required=True, help="the output folder (state, scratch, reports)")
        each.add_argument("--json", type=Path, help="write the report here too")
    args = parser.parse_args()
    for options in (getattr(args, "accept_over_limit", []), getattr(args, "acknowledge_excess", [])):
        repos = [repo for repo, _ in options]
        if len(set(repos)) != len(repos) or any(not reason.strip() for _, reason in options):
            parser.error("each REPO once, with a non-empty REASON")
    checks, report, commands = {"step1": step1, "between": between, "step2": step2}[args.step](args)
    result = {"schema_version": REPORT_SCHEMA, "step": args.step, "ok": checks.ok, "checkout": str(ROOT),
              "head": git("rev-parse", "HEAD").stdout.strip(), "python": sys.executable,
              "state_file": str(state_path(args.out.resolve())), "checks": checks.items, "report": report,
              "commands_not_run": commands}
    text = json.dumps(result, indent=2) + "\n"
    if args.out.resolve().is_dir():
        (args.out.resolve() / f"check_{args.step}.json").write_text(text)
    if args.json:
        args.json.write_text(text)
    for item in checks.items:
        print(f"{item['result'].upper():4} {item['check']}: {item['detail']}")
    for key, value in report.items():
        if key in ("shards", "summary") or value in (None, [], {}):
            continue
        if isinstance(value, list) and all(isinstance(v, str) for v in value):
            for item in value:
                print(f"REPORT {key}: {item}")
        else:
            print(f"REPORT {key}: {json.dumps(value)}")
    for line in report.get("summary", []):
        print(f"REPORT generator {line}")
    for line in commands:
        print(f"COMMAND {line}")
    print(f"{'PASS' if checks.ok else 'FAIL'} {args.step}: {sum(i['result'] == 'pass' for i in checks.items)} of "
          f"{len(checks.items)} checks passed; state {state_path(args.out.resolve())}")
    for item in checks.failed():
        print(f"FAIL {item['check']}: {item['detail']}", file=sys.stderr)
    return 0 if checks.ok else 2


if __name__ == "__main__":
    sys.exit(main())
