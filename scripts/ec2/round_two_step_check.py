#!/usr/bin/env python3
"""Local checks for the two-step round (round 1058): step 1, between the
steps, step 2, the launcher's render of each, the instances after a launch,
and each step's synced round.

No AWS call, no network, no git fetch, and nothing written in the checkout:
the checker reads the checkout it lives in, runs the weight generator into a
scratch folder under --out, and runs the launcher only as a split preview
(MG_PRINT_SPLIT, which exits before any AWS call) in a child with no AWS_*,
GIT_* or launcher variable, no BASH_ENV, ENV or exported function, and a
refusing stand-in aws first on its PATH. Its own git calls get no GIT_*
variable of the caller. Render and launch commands are written as checked
scripts with short invocations. Launcher scripts use `env -i` with an allow-list.

The launch code is pinned by digest (review 3, B3; review 4, B5): `digest`
prints one SHA-256 over every file the launch runs, sources, embeds, imports or
puts on the instances, every byte of each: the launcher is hashed whole except
its generator-written REPO_WEIGHTS_SEC=( ... ) block, which is replaced by one
fixed placeholder line, may hold only numeric rows and comment lines, and must
equal the generator's output (table_reproduced, table_is_regenerated); the two
parts together are the whole file. step1, step2 and render require the digest
on the command line, from the reviewed commit, never from the checkout. The
checker pins itself the same way (review 4, B6): every subcommand but digest
requires --checker-code-sha256 from the monitor and fails before anything else
runs on a difference; a checker cannot vouch for itself, so the reviewer
compares `digest`'s per-file lines with `shasum -a 256`. The owner's values
(7,200 s, 14,400 s, spot, 180 minutes, 40 step-1 instances, 40 step-2 shards)
are literals here. What the launcher actually renders is compared, whole file
by whole file, with a template made from the launcher's own render (review 4,
B7), and only `render` prints a launch.

  digest     the launch code's SHA-256 and the checker's, with each file's and
             the shasum lines; --write-template FILE makes the render template.
  step1      the checkout (commit, clean, origin, the launch-code digest, the
             owner's values in its policy), the table reproduced, the step-1
             list (40 corpus URLs, no name colliding only in the full corpus),
             the repository pins or the recorded decision against them, the
             acceptances over 7,200 s, the preview (one repository per shard,
             all spot), the limits; prints the render line.
  render     --step N [--shard K]: the printed render's output, kept under
             --out/launch: the launch values derived again, every shard spot,
             every rendered user data equal to the template with the plan's
             fields, the pins lines, the AWS CLI configuration; prints the
             launch, the read-only instances commands and the instances check.
             --track-current-scan, which every printed render check passes,
             makes that launch update the local pointer from accepted
             shards, including targeted launches and recoveries.
  instances  --step N: a saved describe-instances answer and each instance's
             saved user data and shutdown behaviour: one spot instance of the
             expected type per planned shard, tagged, launched with the
             rendered user data and terminate; images recorded.
  between    the step-1 round (one marker each, its own launch and status,
             spot, the commit, the pinned commits; a stale sync recognised;
             --exclude-shard for a shard the owner leaves out), the
             regeneration, every repository of the step-2 plan over 7,200 s
             accepted; prints R's commands.
  step2      R: only the table differs, the launch code is step 1's, the plan
             as between wrote it, the preview equals it. The round id can be
             chosen before R exists. It holds the first nine characters of
             the commit both steps scan, differs from step 1's id, and fits
             the launcher's measured user-data budget. Prints the render line.
  after      --step N: the step's round from the state, every shard ended,
             spot, the pinned launch values, the commit, the pinned commits;
             for each recoverable shard its recovery render line (never the
             launcher's hint).

A reviewed --fleet-audit supplies historical forecast times, excluded URLs,
exact source pins and the repositories requiring private shards. This mode
uses Stage 1 receipts from the scanned engine to refine the Stage 2 assignment
and keeps both stages on the same checkout. Full timings require a checked
current publication. An optional stage2_reservations
list sets historical health holds independently of the Stage 1 priorities in
singletons. Between the steps, confirmed healthy scans release reservations
and held or unresolved measured repositories are reserved. The legacy measured mode takes
--round, --attempt and --box-timing and records a regenerated table in R.

Exit 0 only when every check passes; exit 2 with one line per failed check on
stderr otherwise. --json writes the report; a copy is kept under --out. The
state file --out/round_two_step_state.json holds the values, digests and
acceptances, with a digest of itself. Once `render` printed a launch, a
rerun of step1 (or of between, after step 2's) is refused unless
--launch-not-started says it did not happen (recorded). Logs go to
--out/launch, which no rerun touches.
"""

from __future__ import annotations

import argparse
import ast
import base64
import bz2
import difflib
import fcntl
import hashlib
import importlib
import json
import os
import re
import shlex
import shutil
import stat
import subprocess
import sys
import tempfile
import time
from collections import Counter
from collections.abc import Iterable
from datetime import UTC, datetime
from pathlib import Path
from types import ModuleType
from typing import Any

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

STATE_SCHEMA = "metricguard.round_two_step_state.v4"
REPORT_SCHEMA = "metricguard.round_two_step_check.v3"
# --out holds the state, the step-1 list and the launch logs for days: never a
# folder the system cleans (macOS removes /tmp files untouched for three days;
# /var/folders/.../T is the per-user $TMPDIR). Refused, never written to
# (built from parts: the literal reads as a temp-file use to the linter).
TEMPORARY_ROOTS = tuple(Path("/").joinpath(*parts) for parts in (
    ("tmp",), ("private", "tmp"), ("var", "tmp"), ("private", "var", "tmp"), ("var", "folders"),
    ("private", "var", "folders")))
TEMPORARY_ENV = ("TMPDIR", "TEMP", "TMP")
# The launcher's round-name rule (open_ec2_active_findings_scan.sh) and the
# length its user-data budget is sized for ("40-character rounds").
ROUND_ID = re.compile(r"[A-Za-z0-9][A-Za-z0-9._-]*")
ROUND_ID_MAX = 40
SHA = re.compile(r"[0-9a-f]{40}")
HEX64 = re.compile(r"[0-9a-f]{64}")

# The owner's values, literal here and never read from the checkout's policy
# (review 3, B4); a policy that disagrees fails owner_values.
PLAN_LIMIT_SECONDS = 7200  # OWNER-ALL-SPOT-2H-PER-REPO-2026-11-05: no repository planned over 7,200 s
SCAN_TIMEOUT_SECONDS = 14400  # OWNER-SCAN-TIMEOUT-14400-2026-11-06: MG_SCAN_TIMEOUT=14400
MARKET = "spot"  # OWNER-ALL-SPOT-2H-PER-REPO-2026-11-05: every shard spot
INSTANCE_FLOOR_MINUTES = 180  # E-FLEET-22 (POST_ROUND1058_FIX_QUEUE.md): instance limit at least 180 minutes
STEP1_INSTANCES = 40  # YOSSI-DECISIONS-APPROVED-2026-11-26: step 1 has exactly 40 instances
STEP2_SHARDS = 40  # YOSSI-DECISIONS-APPROVED-2026-11-26: step 2 has 40 shards
COUNTS_RULING = "YOSSI-DECISIONS-APPROVED-2026-11-26"

# The launch code (review 3, B3): every file the launch runs, sources, embeds in
# the user data, imports or puts on the instances, read from the launcher down
# to its run-instances call and its user data (the test follows the script
# names and the Python imports, so the list is closed by construction). Its
# digest covers every byte of each file; the launcher's generated weight table
# is the one part replaced by a fixed placeholder (launcher_partition). It is
# given on the command line from the reviewed commit, never read from the
# checkout.
LAUNCHER_FILE = "scripts/ec2/open_ec2_active_findings_scan.sh"
SHARD_HELPER = "scripts/ec2/run_active_findings_shard.sh"
SHARD_OUTCOME_HELPER = "scripts/ec2/shard_repository_outcome.py"
LAUNCH_CODE = (
    (LAUNCHER_FILE, "the launcher (every byte; its generated weight table replaced by one fixed placeholder line)"),
    ("scripts/ec2/stall_guard.py", "embedded in the user data (GUARD_PAYLOAD, launcher :283) and run on the instance"),
    ("scripts/ec2/preflight_shard_helper_contract.py", "run by the launcher before a render or a launch (:1383)"),
    ("scripts/ec2/preflight_helper_identity.py", "run by the launcher before a launch (:1479)"),
    ("scripts/ec2/preflight_integration_completeness.py", "run by the launcher before a launch (:1492)"),
    ("scripts/ec2/fleet_assignment.py", "validates the audited assignment before preview, launch or recovery"),
    ("scripts/ec2/pinned_source_transport.py", "checks the assigned Git transport in the pinned shard helper"),
    (SHARD_HELPER, "sourced by the user data after pinned checkout"),
    (SHARD_OUTCOME_HELPER, "run by the shard helper and provenance uploader for clone and publication outcomes"),
    ("scripts/ec2/provenance_upload.sh", "sourced by the user data (:2051)"),
    ("scripts/ec2/active_findings_artifact_upload.sh", "sourced by the user data (:2053)"),
    ("scripts/oss_scan_simple.sh", "run by the shard helper for each repository; applies MG_SCAN_TIMEOUT"),
    ("scripts/ec2/live_scan_uploader.py", "run by the shard helper and the guard"),
    ("scripts/ec2/check_scan_python.py", "run by the shard helper"),
    ("scripts/ec2/generate_toolchain_support.py", "run by the shard helper and the engine build"),
    ("scripts/ec2/validate_ts_ssa_shard_health.py", "run by the shard helper"),
    ("scripts/ec2/assert_report_source_attribution.py", "run by the shard helper"),
    ("scripts/ec2/bootstrap_ssa_build_dependencies.sh", "run by the shard helper"),
    ("scripts/ec2/build_ec2_ssa_engines.sh", "run by the shard helper"),
    ("scripts/ec2/initialize_go_local_replace_submodules.py", "run by bootstrap_ssa_build_dependencies.sh"),
    ("scripts/ec2/provision_dotnet_targeting_packs.py", "run by bootstrap_ssa_build_dependencies.sh"),
    ("scripts/factory/helper_build_identity.py", "run by build_ec2_ssa_engines.sh and generate_toolchain_support.py"),
    ("scripts/factory/__init__.py", "imported as the scripts.factory package by preflight_helper_identity.py"),
    ("scripts/build_go_ssa.sh", "run by helper_build_identity.py"),
    ("scripts/audit/public_report_corpus.py", "run by oss_scan_simple.sh and the upload helper"),
)
ENGINE_NOTE = ("the engine package: the instances clone and run the scanned commit's own (ENGINE_REV), which is "
               "what the round measures, so the launch-code digest does not pin it")
PLANNER_NOTE = ("the local planner also imports this from the checkout, so the checker-code digest pins that copy")
# Named on the launch path but not launch code, each with why (the test reads
# the references and the imports and requires every one to be in one list or
# the other; an import into the engine package is named here, not followed).
NOT_LAUNCH_CODE = {
    "scripts/ec2/generate_active_findings_weights.py": "plans the table; in the checker's digest",
    "scripts/ec2/round_two_step_check.py": "this checker; in the checker's digest",
    "scripts/ec2/measured_weights_policy.json": "the plan's policy; in the checker's digest",
    "scripts/ec2/ssh_shard.sh": "an operator's tool the launcher names in a hint",
    "scripts/ec2/archive/open_ec2_active_findings_scan_263repo_legacy.sh": "named in a comment",
    "scripts/ec2/canary/prelaunch_canary_repos.txt": "named in a comment",
    "scripts/ec2/preflight_toolchain_frontier.py": "not run by the launcher or the shard helper",
    "metricguard/__init__.py": ENGINE_NOTE + "; " + PLANNER_NOTE,
    "metricguard/core/__init__.py": ENGINE_NOTE + "; " + PLANNER_NOTE,
    "metricguard/core/atomic_write.py": ENGINE_NOTE + " (imported by shard_repository_outcome.py); " + PLANNER_NOTE,
    "metricguard/core/ssa_health_contract.py": ENGINE_NOTE + " (imported by validate_ts_ssa_shard_health.py)",
    "metricguard/core/config.py": ENGINE_NOTE + "; " + PLANNER_NOTE,
    "metricguard/core/report_kinds.py": ENGINE_NOTE + "; " + PLANNER_NOTE,
    "metricguard/core/rulepack.py": ENGINE_NOTE + " (run by run_active_findings_shard.sh)",
    "metricguard/core/provenance.py": ENGINE_NOTE + " (imported and run by provenance_upload.sh)",
}
# The render template (review 4, B7): made by `digest --write-template` from
# the launcher's own validate-only render, tracked, and part of the checker's
# digest.
TEMPLATE_FILE = "scripts/ec2/round_two_step_user_data_template.json"
TEMPLATE_SCHEMA = "metricguard.round_user_data_template.v1"
SUPPLEMENT_EXCLUSIONS_SCHEMA = "metricguard.supplement_exclusions.v1"
# Keep the planning closure explicit. The rehearsal checks it against the
# checkout-local modules and file reads recorded by the generator child.
REPORT_SELECTOR = "scripts/audit/public_report_corpus.py"
MIXED_READER_CODE = (
    ("metricguard/core/atomic_write.py", "metricguard/core/provenance.py",
     "metricguard/core/stall_watchdog.py", "metricguard/core/subprocess_runner.py")
    if (ROOT / REPORT_SELECTOR).is_file() and "validate_canonical_provenance" in (ROOT / REPORT_SELECTOR).read_text()
    else ()
)
CHECKER_CODE = (
    "scripts/ec2/round_two_step_check.py",
    "scripts/ec2/generate_active_findings_weights.py",
    "scripts/ec2/fleet_assignment.py",
    "scripts/ec2/pinned_source_transport.py",
    "scripts/ec2/check_corpus_addresses.py",
    "scripts/ec2/measured_weights_policy.json",
    REPORT_SELECTOR,
    *MIXED_READER_CODE,
    TEMPLATE_FILE,
    "metricguard/__init__.py",
    "metricguard/core/__init__.py",
    "metricguard/core/_build_info.py",
    "metricguard/core/config.py",
    "metricguard/core/customer_scoped_policy.py",
    "metricguard/core/diagnostic_metadata.py",
    "metricguard/core/diagnostic_refusal.py",
    "metricguard/core/error_buffer.py",
    "metricguard/core/report_kinds.py",
    "metricguard/core/scanner.py",
    "metricguard/models/__init__.py",
    "metricguard/models/classification_proof.py",
    "metricguard/models/classification_proof_registry.py",
    "metricguard/models/data/nr_v1/closed_vocabularies.json",
    "metricguard/models/data/nr_v1/proof_transport_matrix.tsv",
    "metricguard/models/data/nr_v2/matrix.py",
    "metricguard/models/finding.py",
    "metricguard/models/fp_proof.py",
    "metricguard/models/go_boundedness_origin.py",
    "metricguard/models/go_source_own_argument.py",
    "metricguard/models/java_fp_proof.py",
    "metricguard/models/row_stamp.py",
    "metricguard/models/verdict_identity.py",
)
# The --checker-code-sha256 this run was given (set once by main); every
# printed checker command carries it.
GIVEN = {"checker_code_sha256": ""}
# The printed commands run under `env -i` with only these names from the
# operator's shell (review 3, C8): no BASH_ENV, ENV, exported function or knob.
ENV_ALLOW = ("HOME", "USER", "LOGNAME", "PATH", "TERM", "LANG", "TMPDIR")
AWS_ALLOW = ("AWS_PROFILE", "AWS_DEFAULT_PROFILE", "AWS_REGION", "AWS_DEFAULT_REGION", "AWS_ACCESS_KEY_ID",
             "AWS_SECRET_ACCESS_KEY", "AWS_SESSION_TOKEN", "AWS_CONFIG_FILE", "AWS_SHARED_CREDENTIALS_FILE",
             "AWS_CA_BUNDLE")


def launch_expectations() -> dict[str, Any]:
    """The one place the launch's expected values live: the policy file's
    launch_expectations (each with its basis). Empty when missing, so every
    check that reads it fails and no command is printed."""
    try:
        return json.loads(POLICY.read_text()).get("launch_expectations") or {}
    except (OSError, ValueError):
        return {}


# Every MG_* knob the launcher reads (launch_expectations.knobs.names, which
# launcher_knobs compares with the launcher): the preview's child drops each.
UNSET = tuple(launch_expectations().get("knobs", {}).get("names", []))
NUMERIC_ROW = re.compile(r"\s*[0-9]+(?: [0-9]+)*\s*")
COMMENT_LINE = re.compile(r"\s*#.*")
HEREDOC = re.compile(r"(?<!<)<<(-?)\s*(['\"]?)([A-Za-z_][A-Za-z0-9_]*)\2")
KNOB_READ = re.compile(r"(?<!\\)\$(?:\{(MG_[A-Z0-9_]+)((?:[:]?[-+=?])[^}]*)?\}|(MG_[A-Z0-9_]+))")
NO_MARKER_NOTE = ("a shard that ends with no terminal marker (a boot failure, a spot notice before the monitor "
                  "started) cannot be recovered with MG_ONLY_SHARDS: it needs the owner's decision, recorded in the "
                  "monitor, before the next check can pass")
LAUNCHER_HINT_NOTE = ("recover a shard only with the recovery line this checker prints (between for step 1, after "
                      "for either step), on the owner's word: never with the launcher's own 'Recover terminal shards "
                      "only' hint, which drops MG_REPOS_FILE, MG_NUM_SHARDS, MG_SCAN_TIMEOUT and "
                      "MG_INSTANCE_MAX_MINUTES and unsets nothing")


def sha256(data: bytes) -> str:
    return hashlib.sha256(data).hexdigest()


def file_sha(path: Path) -> str:
    return sha256(path.read_bytes())


def now() -> str:
    return time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime())


class Checks:
    """Ordered checks: pass, fail or skip (not run because an earlier check failed)."""

    def __init__(self) -> None:
        self.items: list[dict[str, Any]] = []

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

    def failed(self) -> list[dict[str, Any]]:
        return [item for item in self.items if item["result"] == "fail"]


def git(*args: str, nul: bool = False) -> subprocess.CompletedProcess[str]:
    """git on this checkout only: no GIT_* variable of the caller (GIT_DIR or
    GIT_WORK_TREE would make it read another repository), no fsmonitor hook;
    GIT_OPTIONAL_LOCKS=0, so `git status` does not refresh the index."""
    env = {k: v for k, v in os.environ.items() if not k.startswith("GIT_")}
    result = subprocess.run(["git", "-C", str(ROOT), "-c", "core.fsmonitor=false", *args], capture_output=True,
                            text=not nul, timeout=120, check=False,
                            env={**env, "GIT_OPTIONAL_LOCKS": "0"})
    if nul:
        # Preserve raw paths, including carriage returns and non-UTF-8 names.
        return subprocess.CompletedProcess(result.args, result.returncode, os.fsdecode(result.stdout),
                                           os.fsdecode(result.stderr))
    return result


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
    """The caller's environment without any launcher knob, AWS_* or GIT_*
    variable, BASH_ENV, ENV or exported bash function; AWS configuration at
    /dev/null, instance metadata disabled, the stand-in aws first on PATH."""
    drop = set(UNSET) | {"BASH_ENV", "ENV"}
    env = {k: v for k, v in os.environ.items()
           if k not in drop and not k.startswith(("AWS_", "BASH_FUNC_", "GIT_"))}
    env.update({"AWS_CONFIG_FILE": "/dev/null", "AWS_SHARED_CREDENTIALS_FILE": "/dev/null",
                "AWS_EC2_METADATA_DISABLED": "true", "PYTHONDONTWRITEBYTECODE": "1",
                "PATH": f"{stub_dir(out)}{os.pathsep}{os.environ.get('PATH', '')}", **values})
    return env


def clean_env() -> str:
    """The words that rebuild a clean environment under `env -i`: only the
    allowed names, each only when set in the pasting shell (zsh and bash both
    read ${NAME+"NAME=$NAME"} as one word or none). No BASH_ENV, ENV, exported
    function or launcher knob reaches the launcher (review 3, C8)."""
    return " ".join(f'${{{name}+"{name}=${name}"}}' for name in (*ENV_ALLOW, *AWS_ALLOW))


PYTHON_ID_PROGRAM = "import hashlib,json,os,pathlib,sys; p=os.path.realpath(sys.executable); print(json.dumps([p,sys.version,hashlib.sha256(pathlib.Path(p).read_bytes()).hexdigest()]))"
PYTHON_ID_LINE = re.compile(r"^Launcher Python: (.+)$", re.M)
ATTEMPT_MAX_PID_DIGITS = 10
ATTEMPT_WIDTH = len("20990101T000000Z-") + ATTEMPT_MAX_PID_DIGITS
MAX_ATTEMPT = "20990101T000000Z-" + "9" * ATTEMPT_MAX_PID_DIGITS
RECOVERY_SEQUENCE_STEP = 2**32


def launch_environment() -> dict[str, str]:
    """The same pass-through variables as the executable launch script."""
    return {name: os.environ[name] for name in (*ENV_ALLOW, *AWS_ALLOW) if name in os.environ}


def launch_python() -> str:
    env = launch_environment()
    exe = shutil.which("python3", path=env.get("PATH", os.defpath))
    if exe is None:
        raise ValueError("python3 is missing from the scrubbed launch PATH")
    result = subprocess.run([exe, "-I", "-B", "-c", PYTHON_ID_PROGRAM], env=env,
                            capture_output=True, text=True, check=False, timeout=30)
    if result.returncode:
        raise ValueError(f"python3 at {exe}: {result.stderr.strip()}")
    identity = result.stdout.strip()
    _, version, _ = json.loads(identity)
    if tuple(map(int, version.split()[0].split(".")[:2])) < MINIMUM_PYTHON:
        raise ValueError(f"python3 at {exe} is {version.split()[0]}; need Python 3.11 or newer on PATH")
    return identity


def run_launch_preflights(out: Path, round_id: str, engine: str) -> list[str]:
    """Run the launcher's actual local preflights and keep its dry receipts."""
    out.mkdir(mode=0o700, parents=True, exist_ok=True)
    common = ["python3", "-B"]
    commands = (
        ("helper identity", [*common, "scripts/ec2/preflight_helper_identity.py", engine]),
        ("integration completeness", [*common, PREFLIGHT_FILE, engine, "--round", round_id,
                                       "--json", str(out / "integration_completeness.json"),
                                       "--round-manifest", str(out / "ROUND_MANIFEST.json"), "--waiver", ""]),
    )
    problems = []
    for name, cmd in commands:
        log = out / (name.replace(" ", "_") + ".log")
        try:
            result = subprocess.run(cmd, cwd=ROOT, env=launch_environment(), capture_output=True,
                                    text=True, check=False, timeout=900)
        except (OSError, subprocess.SubprocessError) as exc:
            problems.append(f"{name}: {exc}")
            continue
        log.write_text(result.stdout + result.stderr)
        if result.returncode:
            failures = (result.stdout + result.stderr).strip().splitlines()
            detail = "; ".join(failures[-5:])
            problems.append(f"{name} exited {result.returncode}: {detail} ({log})")
    return problems


def write_command(path: Path, body: str) -> str:
    """Save a complete script atomically and print its short invocation."""
    path.parent.mkdir(parents=True, exist_ok=True)
    with tempfile.NamedTemporaryFile(mode="w", dir=path.parent, delete=False) as stream:
        stream.write("#!/bin/bash\nset -eo pipefail\n")
        stream.write(body.removesuffix("\n") + "\n")
        temporary = Path(stream.name)
    temporary.replace(path)
    return f"bash {shlex.quote(str(path))}  # SHA256 {file_sha(path)}"


def recovery_sequence(prior: str) -> str:
    if not re.fullmatch(r"[0-9]{1,20}", prior):
        raise ValueError("invalid prior shard sequence base")
    next_base = str(int(prior) + RECOVERY_SEQUENCE_STEP)
    if len(next_base) > 20:
        raise ValueError("next shard sequence base exceeds the checked width")
    return next_base


def head_guard(commit: str) -> str:
    """The words a launch line starts with (review 4, merge condition 5): the
    checkout is still at the checked commit and has no change, read by git
    with no variable of the pasting shell but PATH (no GIT_DIR)."""
    return (f'test "$(env -i PATH="$PATH" git rev-parse HEAD)" = {commit} && '
            'checkout_status=$(env -i PATH="$PATH" git status --porcelain --untracked-files=all) && '
            """if [ -n "$checkout_status" ]; then printf '%s\\n' "$checkout_status" >&2; false; fi && """)


def launch_manifest_guard(path: Path, digest: str) -> str:
    """Check the generation and its inputs using only shell and system commands."""
    manifest = shlex.quote(str(path))
    replaced = shlex.quote(f"Launch was replaced or withdrawn (manifest missing): {path}")
    changed = shlex.quote(f"Launch manifest changed or unreadable: {path}")
    return (f"if [ ! -f {manifest} ]; then printf '%s\\n' {replaced} >&2; false; "
            f'elif [ "$(env -i PATH="$PATH" shasum -a 256 < {manifest})" = {shlex.quote(digest + "  -")} ]; then '
            f'env -i PATH="$PATH" shasum -a 256 -c --strict --quiet -- {manifest} >&2; '
            f"else printf '%s\\n' {changed} >&2; false; fi && ")


def command_text(values: dict[str, str], round_id: str, note: str, log: Path, append: bool = True,
                 awake: bool = True, head: str = "", manifest: tuple[Path, str] | None = None,
                 recovery: tuple[str, str] | None = None, python_id: str = "") -> str:
    """The launcher script body: into the checkout, under
    `env -i` with the allow-list and the step's values only, /bin/bash with no
    profile or rc file, its output kept outside /tmp (appended for a launch);
    a launch first checks HEAD, the working tree and its generation's manifest."""
    assigned = " ".join(f"{k}={shlex.quote(v)}" for k, v in values.items())
    interpreter = (f'if [ "$(env -i {clean_env()} python3 -I -B -c {shlex.quote(PYTHON_ID_PROGRAM)})" '
                   f'= {shlex.quote(python_id)} ]; then :; else echo "Launcher Python changed; render again." >&2; '
                   'false; fi && ') if python_id else ""
    recover_args = f" --recover-from {shlex.join(recovery)}" if recovery else ""
    return (f"cd {shlex.quote(str(ROOT))} && {head_guard(head) if head else ''}"
            f"{launch_manifest_guard(*manifest) if manifest else ''}{interpreter}"
            f"{'caffeinate -i ' if awake else ''}env -i {clean_env()} {assigned} "
            f"/bin/bash --noprofile --norc {shlex.quote(str(LAUNCHER))} {shlex.quote(round_id)}{recover_args} 2>&1 | "
            f"tee {'-a ' if append else ''}{shlex.quote(str(log))}   # NOT RUN: {note}")


def launch_logs(out: Path) -> Path:
    """Launch, render and recovery logs: a folder no rerun of the checker
    replaces (only <step>.pending and <step> are), created, never emptied."""
    folder = out / "launch"
    folder.mkdir(parents=True, exist_ok=True)
    return folder


def render_paths(out: Path, round_id: str, shard: int | None = None, generation: int = 1) -> dict[str, Path]:
    """Where a render's output is kept: its stdout (tee), the rendered user
    data of every shard (MG_USER_DATA_DIR) and the launcher's report."""
    stem = out / "launch" / (f"{round_id}-S{shard}" if shard else round_id)
    if generation > 1:
        stem = stem.with_name(f"{stem.name}.render-{generation}")
    return {"log": Path(f"{stem}-render.log"), "dir": Path(f"{stem}-user-data"),
            "report": Path(f"{stem}-user-data.tsv"), "launch_log": Path(f"{stem}-launch.log"),
            "verified": Path(f"{stem}-verified")}


def launch_generation(state: dict[str, Any] | None, step: str, round_id: str, shard: int | None) -> int:
    """Keep each checked full launch or recovery at its own path."""
    return 1 + sum(1 for entry in (state or {}).get("launches_printed", [])
                   if entry["step"] == step and entry["round"] == round_id and entry["shard"] == shard)


def checker_command(sub: str, out: Path, *extra: str, note: str) -> str:
    return (f"cd {shlex.quote(str(ROOT))} && {shlex.quote(sys.executable)} {shlex.quote(str(CHECKER))} {sub} --out "
            f"{shlex.quote(str(out))} --checker-code-sha256 {GIVEN['checker_code_sha256']} "
            f"{' '.join(shlex.quote(x) for x in extra)}   # NOT RUN: {note}")


def render_block(values: dict[str, str], round_id: str, out: Path, step: str, digest: str,
                 shard: int | None = None, generation: int = 1,
                 recovery: tuple[str, str] | None = None) -> list[str]:
    """A step's (or a recovery's) commands up to the render check, in the
    order to run them, all NOT RUN: the session first, then everything inside
    it, in one shell (review 2, C5). The launch itself is printed only by
    `render`, after its checks pass (review 3)."""
    launch_logs(out)
    paths = render_paths(out, round_id, shard, generation)
    render = {**({"MG_ONLY_SHARDS": str(shard)} if shard else {}), **values, "MG_VALIDATE_USER_DATA_ONLY": "1",
              "MG_USER_DATA_DIR": str(paths["dir"]), "MG_USER_DATA_REPORT": str(paths["report"])}
    what = f"recovery of S{shard}" if shard else f"step {step}"
    return [
        f"tmux new-session -s {shlex.quote(round_id)}   # NOT RUN: first: a session that survives the terminal; "
        "run every command below inside it, in that one shell (for a recovery, the step's session)",
        "aws sts get-caller-identity   # NOT RUN: inside the session, read-only: the account the launch will use "
        "(the session's environment, which the launch inherits); record it in the monitor",
        write_command(paths["log"].with_suffix(".sh"),
                      command_text(render, round_id, f"{what}: validate-only, no AWS", paths["log"],
                                   append=False, awake=False, recovery=recovery)),
        write_command(paths["log"].with_suffix(".check.sh"),
                      checker_command("render", out, "--step", step, *(["--shard", str(shard)] if shard else []),
                                      *(["--recover-from", *recovery] if recovery else []),
                                      "--launch-code-sha256", digest, "--track-current-scan",
                                      note="check the render and issue the launch script, which points the "
                                           "monitoring pointer at the shards it starts")),
    ]


def recovery_command(values: dict[str, str], round_id: str, out: Path, k: int, step: str, digest: str,
                     launch: dict[str, str]) -> str:
    """Write the selected shard's exact recovery render and checker commands."""
    state, _ = load_state(out)
    generation = launch_generation(state, step, round_id, k)
    try:
        recovery = (launch["attempt"], recovery_sequence(launch.get("sequence_base", "0")))
        if not re.fullmatch(r"[0-9]{8}T[0-9]{6}Z-[0-9]{1,10}", recovery[0]):
            raise ValueError("invalid prior attempt")
    except (KeyError, ValueError) as exc:
        return f"the recovery command is withheld: {exc}"
    render, check = render_block(values, round_id, out, step, digest, shard=k, generation=generation,
                                 recovery=recovery)[2:]
    return f"{render} ; THEN {check}"


def step1_view(folder: Path, excluded: list[dict[str, Any]], work: Path) -> Path:
    """The step-1 round as the generator reads it: the synced folder itself,
    or, with shards excluded on the owner's decision (review 3, L7), a copy
    without those shard folders and without their URLs in _corpus.txt, so
    their repositories keep their earlier weights and flags."""
    if not excluded:
        return folder
    if work.exists():
        shutil.rmtree(work)
    view = work / folder.name
    view.mkdir(parents=True)
    gone_shards = {f"shard-{e['shard']}" for e in excluded}
    gone_urls = {e["url"] for e in excluded}
    corpus = (folder / "_corpus.txt").read_bytes().decode().split("\n")[:-1]
    (view / "_corpus.txt").write_bytes("".join(f"{u}\n" for u in corpus if u not in gone_urls).encode())
    for path in sorted(folder.iterdir()):
        if path.name in gone_shards or path.name == "_corpus.txt":
            continue
        if path.is_dir():
            shutil.copytree(path, view / path.name)
        else:
            shutil.copyfile(path, view / path.name)
    return view


# ── state ────────────────────────────────────────────────────────────────────

def state_path(out: Path) -> Path:
    return out / "round_two_step_state.json"


def state_digest(state: dict[str, Any]) -> str:
    body = {k: v for k, v in state.items() if k != "state_sha256"}
    return sha256(json.dumps(body, sort_keys=True, separators=(",", ":")).encode())


def load_state(out: Path) -> tuple[dict[str, Any] | None, str]:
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


def save_state(out: Path, state: dict[str, Any]) -> None:
    state = {**state, "state_sha256": state_digest(state)}
    path = state_path(out)
    tmp = path.with_suffix(".tmp")
    tmp.write_text(json.dumps(state, indent=2, sort_keys=True) + "\n")
    tmp.replace(path)


def same_values(checks: Checks, state: dict[str, Any] | None, problem: str, out: Path, given: dict[str, object],
                need: tuple[str, ...], *, checker: dict | None = None) -> bool:
    """The state file decides; a value given again must equal it."""
    if problem:
        return checks.add("state", False, problem, "the state file")
    if state is None:
        return checks.add("state", False, "no state file under --out: run step1 with this --out first",
                          "the state file")
    missing = [section for section in need if section not in state]
    # The checkout is a value too: the checker runs from the one it checks.
    expected = state
    if checker:
        expected = {**state, "checkout": checker["checkout"], "checker_code_sha256": checker["checker_code_sha256"]}
    differ = [f"{key} {value!r} (state: {expected.get(key)!r})" for key, value in
              {**given, "checkout": str(ROOT)}.items() if value is not None and expected.get(key) != value]
    if missing or differ:
        return checks.add("state", False, "; ".join(
            [*(f"the state has no {s} section: run {s} first" for s in missing),
             *(f"{d} differs from the state file; a new value needs a new --out folder" for d in differ)]),
            "the state file")
    return checks.add("state", True, f"round {state['round1']}, commit {state['commit']}, subnet spread "
                      f"{state['subnet_spread']} (from {state_path(out)})", "the state file")


# ── shared checks ────────────────────────────────────────────────────────────

def temporary_roots() -> list[Path]:
    """The folders the system cleans: the fixed roots, the temporary folder
    the environment names and the one Python would use, each as given and
    resolved (a symlink to one is one)."""
    roots = [*TEMPORARY_ROOTS, *(Path(os.environ[name]) for name in TEMPORARY_ENV if os.environ.get(name)),
             Path(tempfile.gettempdir())]
    found: list[Path] = []
    for root in roots:
        for path in (root.absolute(), root.resolve()):
            if path not in found and path != Path("/"):
                found.append(path)
    return found


def file_identity(path: Path) -> tuple[int, int] | None:
    try:
        stat = path.stat()
    except OSError:
        return None
    return stat.st_dev, stat.st_ino


def under_temporary(out: Path, roots: list[Path]) -> list[str]:
    """The temporary roots --out lies under, by path and by file identity:
    every existing ancestor of the resolved path is compared with each root
    by device and inode, so a case variant (/Private/Tmp) or a firmlink
    (/System/Volumes/Data/private/tmp) is the root it names (review 3, 1)."""
    raw, resolved = out.absolute(), out.resolve()
    ancestors = {identity for path in (resolved, *resolved.parents) if (identity := file_identity(path))}
    found = []
    for root in roots:
        identity = file_identity(root)
        if any(path == root or root in path.parents for path in (raw, resolved)) or (
                identity is not None and identity in ancestors):
            found.append(str(root))
    return found


def check_out_location(checks: Checks, out: Path) -> bool:
    roots = temporary_roots()
    temporary = under_temporary(out, roots)
    if under_temporary(out, [ROOT]):
        return checks.add("out_location", False, f"--out {out.resolve()} is inside the launch checkout {ROOT}; "
                          "its generated files would make the checkout untracked-dirty", "the argument, the checkout")
    return checks.add("out_location", not temporary,
                      f"--out {out.absolute()} (resolved {out.resolve()}) is under {temporary[0]}, which the system "
                      "cleans: keep the state, the step-1 list and the launch logs outside it" if temporary else
                      f"--out {out.resolve()} is outside {[str(r) for r in roots]}", "the argument, the environment")


def check_round_id(checks: Checks, name: str, value: str) -> bool:
    if re.search(r"(?:-S[0-9]+|\.render-[0-9]+)\Z", value, re.IGNORECASE):
        return checks.add(name, False, f"{value!r}: the endings -S<digits> and .render-<digits> are reserved "
                          "for shard recoveries and later renders; use a name like round-abc123def", "the argument")
    ok = bool(ROUND_ID.fullmatch(value)) and len(value) <= ROUND_ID_MAX
    return checks.add(name, ok, f"{value!r}: {len(value)} characters, the launcher's round-name rule "
                      f"and at most {ROUND_ID_MAX} characters (its user-data budget)", "the argument")


def check_head(checks: Checks, commit: str, hint: str = "") -> bool:
    head = git("rev-parse", "HEAD").stdout.strip()
    return checks.add("checkout_commit", head == commit, f"HEAD {head or '?'}, stated {commit}" + (
        f"; {hint}" if hint and head != commit else ""), "git rev-parse HEAD")


PREFLIGHT_FILE = "scripts/ec2/preflight_integration_completeness.py"


def preflight_inputs() -> list[str]:
    """The files the launcher's integration-completeness preflight reads, as
    its own module-level *_RELATIVE constants name them (parsed, not run)."""
    try:
        tree = ast.parse((ROOT / PREFLIGHT_FILE).read_text())
    except (OSError, SyntaxError, ValueError):
        return [f"{PREFLIGHT_FILE} (unreadable: its inputs are unknown)"]
    return [node.value.value for node in tree.body if isinstance(node, ast.Assign) and len(node.targets) == 1
            and isinstance(node.targets[0], ast.Name) and node.targets[0].id.endswith("_RELATIVE")
            and isinstance(node.value, ast.Constant) and isinstance(node.value.value, str)]


def protected_checkout_problems(commit: str, protected: set[str]) -> list[str]:
    """Read the checkout against C's full Git blobs, including symlink targets."""
    tree = git("--no-replace-objects", "--literal-pathspecs", "ls-tree", "-r", "-z", commit,
               "--", "metricguard", *sorted(protected), nul=True)
    if tree.returncode:
        return [f"cannot list protected blobs at {commit}: {tree.stderr.strip()}"]
    problems = []
    seen = set()
    for record in tree.stdout.split("\0")[:-1]:
        header, path = record.split("\t", 1)
        mode, kind, blob = header.split()
        seen.add(path)
        target = ROOT / path
        try:
            disk_mode = target.lstat().st_mode
            if target.parent.resolve() != target.parent or kind != "blob":
                raise ValueError("unexpected path or Git object type")
            if mode == "120000" and stat.S_ISLNK(disk_mode):
                data = os.fsencode(os.readlink(target))
            elif stat.S_ISREG(disk_mode) and mode == ("100755" if disk_mode & stat.S_IXUSR else "100644"):
                data = target.read_bytes()
            else:
                raise ValueError(f"expected Git mode {mode}")
            header = f"blob {len(data)}\0".encode()
            if hashlib.sha1(header + data, usedforsecurity=False).hexdigest() != blob:
                raise ValueError(f"bytes differ from {commit}'s blob")
        except (OSError, ValueError) as exc:
            problems.append(f"{path!r}: {exc}")
    problems.extend(f"{path!r}: missing from {commit}" for path in sorted(protected - seen))
    if not any(path.startswith("metricguard/") for path in seen):
        problems.append(f"metricguard/: missing from {commit}")
    # check_clean rejects ordinary untracked paths. Cover ignored engine paths
    # outside its usual launch and checker directories as well.
    ignored = git("ls-files", "--others", "--ignored", "--exclude-standard", "-z", "--", "metricguard/", nul=True)
    if ignored.returncode:
        problems.append(f"cannot inventory ignored engine paths: {ignored.stderr.strip()}")
    problems.extend(f"{path!r}: ignored engine path" for path in ignored.stdout.split("\0")[:-1])
    return problems


def follow_on_state(checks: Checks, state: dict | None, problem: str, out: Path, given: dict[str, object],
                    need: tuple[str, ...]) -> tuple[bool, dict]:
    """Admit H for the sealed fleet route. The historical table route uses R."""
    checker = {}
    if state and state.get("fleet_audit"):
        commit = state["commit"]
        head = git("rev-parse", "HEAD").stdout.strip()
        if head != commit:
            reads = "git merge-base, git diff -z, git ls-tree -z, protected files on disk"
            if (not SHA.fullmatch(commit) or not SHA.fullmatch(head)
                    or git("--no-replace-objects", "merge-base", "--is-ancestor", commit, head).returncode):
                return checks.add("checker_descendant", False, f"HEAD {head or '?'} does not descend from {commit}",
                                  reads), {}
            diff = git("--no-replace-objects", "diff", "--no-ext-diff", "--no-textconv", "--no-renames",
                       "--no-relative", "--ignore-submodules=none", "--name-only", "-z", commit, head, nul=True)
            if diff.returncode:
                return checks.add("checker_descendant", False, f"could not read C-to-HEAD diff: {diff.stderr.strip()}",
                                  reads), {}
            paths = diff.stdout.split("\0")[:-1]
            inputs = preflight_inputs()
            protected = set(dict(LAUNCH_CODE)) | set(inputs)
            checker_only = set(CHECKER_CODE) - protected
            refused = [path for path in paths if path.startswith("metricguard/")
                       or (path not in checker_only and not path.startswith("tests/"))]
            if refused or len(set(inputs)) != 3:
                detail = f"forbidden C-to-HEAD paths: {refused}" if refused else f"invalid integration inputs: {inputs}"
                return checks.add("checker_descendant", False, detail, reads), {}
            problems = protected_checkout_problems(commit, protected)
            if problems:
                return checks.add("checker_descendant", False, "\n".join(problems), reads), {}
            digest = GIVEN["checker_code_sha256"]
            if not check_checker_code(Checks(), digest):
                return checks.add("checker_descendant", False, "the supplied checker digest does not match HEAD's "
                                  "checkout; use the reviewed --checker-code-sha256", reads), {}
            checker = {"checkout": str(ROOT), "commit": head, "checker_code_sha256": digest, "paths": paths}
            checks.add("checker_descendant", True, f"HEAD {head} descends from {commit}; checked paths: {paths}", reads)
    if not same_values(checks, state, problem, out, given, need, checker=checker):
        return False, {}
    if checker and state is not None:
        state["checker_descendant"] = checker
    return True, checker


def launch_code_pathspecs() -> list[str]:
    """The folders that hold launch-code and checker files, as git pathspecs:
    each folder whole, except one that holds another of them (scripts/),
    whose own entries only are read (its other tools are not launch code)."""
    folders = sorted({str(Path(p).parent) for p in (*dict(LAUNCH_CODE), *CHECKER_CODE)})
    return [f":(glob){folder}/*" if any(other.startswith(folder + "/") for other in folders) else folder
            for folder in folders]


def check_clean(checks: Checks) -> bool:
    """No change and no untracked file (git status), no ignored file in a
    launch-code folder (a planted .pyc or helper there would be read), no
    watched file hidden by the assume-unchanged or skip-worktree bit, and the
    bytes on disk of every launch-code, checker and preflight-input file equal
    to HEAD's blob (review 3, C6; review 4, B5). Hiding bits elsewhere are
    reported, the sparse checkout's apart from the others (H4)."""
    status = git("status", "--porcelain", "--untracked-files=all")
    lines = status.stdout.splitlines()
    preflight = preflight_inputs()
    watched = list(dict.fromkeys([*dict(LAUNCH_CODE), *CHECKER_CODE, *preflight]))
    hidden = [(line[:1], line[2:]) for line in git("ls-files", "-v").stdout.splitlines()
              if line[:1].islower() or line[:1] == "S"]
    hidden_watched = [f"{tag} {path}" for tag, path in hidden if path in watched]
    # A skip-worktree entry absent on disk is the sparse checkout's; one present
    # on disk, or an assume-unchanged entry, hides a file git would compare.
    sparse = [path for tag, path in hidden if tag == "S" and not os.path.lexists(ROOT / path)]
    other_bits = [f"{tag} {path}" for tag, path in hidden if not (tag == "S" and not os.path.lexists(ROOT / path))]
    pathspecs = launch_code_pathspecs()
    ignored = git("status", "--porcelain", "--ignored=matching", "--untracked-files=all", "--", *pathspecs)
    ignored_lines = [line for line in ignored.stdout.splitlines() if line.startswith("!! ")]
    absent = [path for path in watched if not (ROOT / path).is_file()]
    present = [path for path in watched if path not in absent]
    on_disk = git("hash-object", "--", *present).stdout.split() if present else []
    in_head = {line.split("\t", 1)[1]: line.split()[2] for line in
               git("ls-tree", "HEAD", "--", *watched).stdout.splitlines() if "\t" in line}
    differ = [path for path, blob in zip(present, on_disk, strict=False) if in_head.get(path) != blob]
    if len(on_disk) != len(present):
        differ = [f"git hash-object read {len(on_disk)} of {len(present)} files"]
    problems = []
    if status.returncode != 0 or ignored.returncode != 0:
        problems.append(f"git status failed: {(status.stderr or ignored.stderr).strip()}")
    elif lines:
        problems.append(f"{len(lines)} changed or untracked paths: " + "; ".join(lines[:8]) +
                        (" ..." if len(lines) > 8 else ""))
    if ignored_lines:
        caches = git("ls-files", "--others", "--ignored", "--exclude-standard", "-z", "--", *pathspecs)
        cache_dirs = sorted({str(Path(path).parent) for path in caches.stdout.split("\0")
                             if Path(path).parent.name == "__pycache__"})
        remove = shlex.join(["rm", "-rf", "--", *cache_dirs]) if cache_dirs else ""
        problems.append(f"{len(ignored_lines)} ignored files in the launch-code folders {pathspecs} (Python can "
                        "read ignored files): " + "; ".join(ignored_lines) +
                        (f"; remove the named bytecode folders: cd {shlex.quote(str(ROOT))} && {remove}"
                         if remove else ""))
    if hidden_watched:
        problems.append(f"hidden from git status by assume-unchanged (lower-case tag) or skip-worktree (S): "
                        f"{hidden_watched}")
    if absent:
        problems.append(f"missing on disk (the launch reads them; {worktree_recipe(inline=True)}): {absent}")
    if differ:
        problems.append(f"bytes on disk differ from HEAD's blob: {differ}")
    return checks.add("checkout_clean", not problems, "; ".join(problems) or (
        f"no change, no untracked file, no ignored file in {pathspecs}; {len(watched)} launch-code, checker and "
        f"integration-preflight input files equal HEAD's blobs; hiding bits: {len(sparse)} skip-worktree entries of "
        f"the sparse checkout (absent on disk); {len(other_bits)} others"
        + (f" (none watched): {other_bits[:6]}" if other_bits else "")),
        "git status (--ignored), git ls-files -v, git hash-object against git ls-tree HEAD, "
        f"{PREFLIGHT_FILE}'s *_RELATIVE names")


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
    # What git would actually fetch from and push to: every URL, after any
    # url.<base>.insteadOf / pushInsteadOf rewrite (review 2, finding 1).
    fetch = git("remote", "get-url", "--all", "origin").stdout.split()
    push = git("remote", "get-url", "--push", "--all", "origin").stdout.split()
    urls = [*fetch, *push]
    same_remote = bool(clone) and bool(fetch) and bool(push) and all(
        normal_repository(u) == normal_repository(clone or "") for u in urls)
    ref = git("rev-parse", "--verify", "--quiet", "refs/remotes/origin/main^{commit}").stdout.strip()
    on_main = bool(ref) and git("merge-base", "--is-ancestor", commit, ref).returncode == 0
    when = git("log", "-1", "--format=%ci", ref).stdout.strip() if ref else ""
    return checks.add("commit_on_origin_main", same_remote and on_main,
                      f"origin fetches from {fetch or 'nothing'} and pushes to {push or 'nothing'} "
                      f"({'the' if same_remote else 'NOT only the'} repository the instances clone, "
                      f"{clone or 'not found in the launcher'}); origin/main {ref or 'missing'} ({when}) as of "
                      "the local refs, no fetch: " + ("contains the commit" if on_main else "does NOT contain the commit"),
                      "git remote get-url --all [--push] origin, the launcher's clone URL, git merge-base --is-ancestor")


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


# The generator child runs under this bootstrap, which records, after the
# generator's own exit, every module it loaded and the names of its
# environment: the modules are checked like the checker's own.
CHILD_BOOT = """\
import json, os, runpy, sys
report, script = sys.argv[1], sys.argv[2]
sys.argv = sys.argv[2:]
sys.path[0] = os.path.dirname(script)
root = os.path.realpath(os.getcwd()) + os.sep
opened = set()
def record_open(event, args):
    if event == "open" and isinstance(args[0], (str, bytes)):
        path = os.path.realpath(os.fsdecode(args[0]))
        if path.startswith(root):
            opened.add(path)
sys.addaudithook(record_open)
try:
    runpy.run_path(script, run_name="__main__")
finally:
    modules = {name: getattr(module, "__file__", None) for name, module in list(sys.modules.items())}
    with open(report, "w") as stream:
        json.dump({"modules": modules, "opened": sorted(path for path in opened if os.path.isfile(path)),
                   "environment": sorted(os.environ)},
                  stream, indent=1, sort_keys=True)
"""


def commit_names() -> set[str]:
    """The top-level names of the checked-out commit (all of its tree, so a
    sparse checkout still names a package it did not check out)."""
    listed = git("ls-tree", "--name-only", "HEAD").stdout.split()
    return {name.removesuffix(".py") for name in listed}


def foreign_modules(modules: dict[str, str | None]) -> list[str]:
    """Modules loaded from outside the checkout: any of the commit's own
    packages from elsewhere, or anything from outside both the checkout and
    the interpreter's own installation (its prefix and base prefix)."""
    root = ROOT.resolve()
    library = {Path(p).resolve() for p in (sys.prefix, sys.base_prefix, sys.exec_prefix, sys.base_exec_prefix)}
    own = commit_names()
    found = []
    for name, file in sorted(modules.items()):
        if not file:
            continue  # built-in, frozen, or a namespace package (its modules are checked themselves)
        path = Path(file).resolve()
        if path == root or root in path.parents:
            continue
        if name.split(".")[0] in own or not any(lib in path.parents for lib in library):
            found.append(f"{name} from {path}")
    return found


SOURCE_ONLY_CONES = tuple(Path(path) for path in (".claude/rules", "metricguard", "tests", "scripts"))


def worktree_recipe(*, inline: bool = False) -> str:
    paths = launch_expectations().get("worktree_paths", {}).get("value", [])
    directories: set[Path] = set()
    file_parents: set[Path] = set()
    for entry in paths:
        path = Path(entry)
        if entry.endswith("/"):
            if not any(path.is_relative_to(cone) for cone in SOURCE_ONLY_CONES):
                directories.add(path)
        else:
            file_parents.add(path.parent)

    # Cone mode includes the immediate files in each ancestor of a selected directory.
    cones = (*SOURCE_ONLY_CONES, *directories)
    directories.update(
        folder for folder in file_parents
        if not any(folder.is_relative_to(cone) or cone.is_relative_to(folder) for cone in cones)
        and not any(folder in other.parents for other in file_parents)
    )
    intro = "a dedicated worktree at the commit. Set WORKTREE, BRANCH and SHA, then run from the main checkout:"
    commands = ['MG_WORKTREE_SOURCE_ONLY=1 scripts/campaign/new_worktree.sh "$WORKTREE" "$BRANCH" "$SHA"']
    if directories:
        commands.append('git -C "$WORKTREE" sparse-checkout add -- '
                        + " ".join(shlex.quote(path.as_posix()) for path in sorted(directories)))
    return f"{intro} {' && '.join(commands)}" if inline else "\n".join((intro, *commands))


def weight_generator() -> ModuleType:
    """Load this checkout's planner only when a subcommand needs it."""
    return importlib.import_module("generate_active_findings_weights")


def fleet_assignment_module() -> ModuleType:
    """Load the assignment code when planning needs it, after the CLI digest gate."""
    return importlib.import_module("fleet_assignment")


def check_modules(checks: Checks) -> bool:
    """Review 2, item F: the checker and the generator it imported run from
    this checkout, not from another one's files (a sparse worktree without
    metricguard/ imports main's through the editable install)."""
    weight_generator()
    loaded = {name: getattr(module, "__file__", None) for name, module in list(sys.modules.items())}
    foreign = foreign_modules(loaded)
    return checks.add("modules_from_checkout", not foreign,
                      f"{len(foreign)} loaded from outside {ROOT}: {foreign[:6]}; use {worktree_recipe(inline=True)}"
                      if foreign
                      else f"every module the checker and the generator loaded is this checkout's or the "
                      f"interpreter's ({sys.executable})", "sys.modules, git ls-tree HEAD")


def run_generator(work: Path, out: Path, inputs: dict[str, Any], extra: list[str]) -> subprocess.CompletedProcess[str]:
    """The checkout's generator on a scratch copy of the checkout's launcher,
    in the neutralized child, under CHILD_BOOT (its modules: child.json)."""
    work.mkdir(parents=True, exist_ok=True)
    shutil.copyfile(LAUNCHER, work / "launcher.sh")
    command = [sys.executable, "-B", "-c", CHILD_BOOT, str(work / "generator_child.json"), str(GENERATOR),
               "--launcher", str(work / "launcher.sh"),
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


def generator_problem(done: subprocess.CompletedProcess[str], work: Path) -> str:
    """Why a generator run cannot be used: its own refusal, or a module it
    loaded from outside the checkout (from its child.json)."""
    if done.returncode != 0:
        return " ".join(done.stderr.strip().splitlines()[-1:])[:600] + "".join(
            f"; {item}" for item in excess_items(done.stderr))
    try:
        child = json.loads((work / "generator_child.json").read_text())
    except (OSError, ValueError) as exc:
        return f"the generator child's module record is missing: {exc}"
    foreign = foreign_modules(child["modules"])
    return (f"the generator loaded {len(foreign)} modules from outside {ROOT}: {foreign[:6]}; "
            f"use {worktree_recipe(inline=True)}") if foreign else ""


def excess_items(stderr: str) -> list[str]:
    """The generator's excess refusal, repository by repository, with the
    acknowledgment each would need."""
    return [f"{repo}: newer {newer} s against attempt {old} s; investigate, and only on a decision add "
            f'--acknowledge-excess {repo} "<reason>"'
            for repo, newer, old in re.findall(r"(\S+) newer (\d+) s \(.*?\) against attempt (\d+) s", stderr)]


def run_preview(checks: Checks, work: Path, out: Path, round_id: str, values: dict[str, str],
                *, original_corpus: Path | None = None) -> dict[str, Any] | None:
    """The launcher's split preview (it exits before any AWS call), in the
    neutralized child; a call to the stand-in aws fails the check."""
    preview = work / "preview.json"
    preview.unlink(missing_ok=True)
    write_stub(out)
    before = len(stub_calls(out))
    env = child_env(out, {**values, "MG_PRINT_SPLIT": "1", "MG_PRINT_SPLIT_JSON": str(preview)})
    args = ["bash", str(LAUNCHER), round_id, *(("--supplement-from", str(original_corpus)) if original_corpus else ())]
    done = subprocess.run(args, cwd=ROOT, env=env, capture_output=True, text=True, timeout=900, check=False)
    (work / "preview_stdout.txt").write_text(done.stdout + done.stderr)
    calls = stub_calls(out)[before:]
    banner = ">>> Shard plan:"
    ok = done.returncode == 0 and preview.is_file() and banner in done.stdout and not calls
    checks.add("preview", ok,
               (f"the launcher called aws during its preview ({len(calls)} calls to the stand-in, first: "
                f"{calls[0][:200]})" if calls else "") or
               f"rc {done.returncode}; " + (banner if banner in done.stdout else "no plan banner") + "; 0 aws calls",
               "the launcher, MG_PRINT_SPLIT, in a child without AWS_* variables")
    return json.loads(preview.read_text()) if ok else None


def run_render_child(work: Path, out: Path, round_id: str, values: dict[str, str],
                     name: str, recovery: tuple[str, str] | None = None, *,
                     original_corpus: Path | None = None) -> tuple[subprocess.CompletedProcess[str], Path, Path, list[str]]:
    """The launcher's validate-only render (it exits before any AWS call) in
    the neutralized child with the stand-in aws: the run, the user-data
    folder, its report and the stand-in's calls."""
    folder, report = work / f"{name}-user-data", work / f"{name}-user-data.tsv"
    if folder.exists():
        shutil.rmtree(folder)
    report.unlink(missing_ok=True)
    folder.mkdir(parents=True)
    write_stub(out)
    before = len(stub_calls(out))
    env = child_env(out, {**values, "MG_VALIDATE_USER_DATA_ONLY": "1", "MG_USER_DATA_DIR": str(folder),
                          "MG_USER_DATA_REPORT": str(report)})
    args = ["bash", str(LAUNCHER), round_id, *(("--recover-from", *recovery) if recovery else ())]
    if original_corpus is not None:
        args.extend(("--supplement-from", str(original_corpus)))
    done = subprocess.run(args, cwd=ROOT, env=env, capture_output=True, text=True,
                          timeout=900, check=False)
    (work / f"{name}-render.log").write_text(done.stdout + done.stderr)
    return done, folder, report, stub_calls(out)[before:]


def report_rows(path: Path) -> list[list[str]]:
    """The launcher's user-data report (MG_USER_DATA_REPORT): round_id,
    engine_sha, attempt_id, shard, repo_count, bytes, limit_bytes,
    warning_threshold_bytes, percent, status."""
    lines = path.read_text().splitlines()[1:] if path.is_file() else []
    return [row for row in (line.split("\t") for line in lines) if len(row) >= 10]


def check_round_budget(checks: Checks, work: Path, out: Path, round_id: str, values: dict[str, str], shards: int,
                       pins_value: str) -> None:
    """Check the actual render and estimate the change in round-id room."""
    done, _, report, calls = run_render_child(work, out, round_id, {**values, "MG_SCAN_ATTEMPT_ID": MAX_ATTEMPT}, "budget")
    rows = report_rows(report)
    budget = int(weight_generator().launcher_constant(LAUNCHER.read_text(), "USER_DATA_INTERNAL_BUDGET_BYTES"))
    size, worst = max(((int(row[5]), row[3]) for row in rows), default=(0, "?"))
    over = [f"{r[3]} {r[5]} bytes {r[9]}" for r in rows if r[9] not in ("OK", "WARN")]
    assigned = "MG_FLEET_ASSIGNMENT" in values
    recovery_width = 20 if assigned else len(recovery_sequence("1"))
    recovery_size = size + recovery_width - len("1")
    recovery_description = f"recovery at sequence width {recovery_width} is" if assigned else "first recovery"
    ok = done.returncode == 0 and not calls and len(rows) == shards and not over and recovery_size <= budget
    what = f"the launcher's render of step 2 with this {len(round_id)}-character round id" + (
        " and the repository pins" if pins_value != "none" else "")
    # The ASCII round id is substituted once. The separate attempt line
    # contains the render process's PID, whose decimal width may change.
    hint = (f"; estimated round-id limit from these shards: {len(round_id) + budget - recovery_size} characters; "
            "the next render decides") if rows else ""
    detail = (f"; rc {done.returncode}, {len(rows)} of {shards} shards rendered" +
              (f"; over: {over[:4]}" if over else "") + (f", {len(calls)} aws calls" if calls else "")) if not ok else ""
    checks.add("round_id_budget", ok, f"{what}: largest measured user data {worst} {size} bytes against the "
               f"launcher's {budget}-byte internal budget; {recovery_description} "
               f"{recovery_size} bytes with maximum "
               f"attempt width {ATTEMPT_WIDTH} (USER_DATA_INTERNAL_BUDGET_BYTES){hint}{detail}",
        f"the launcher's validate-only render, {report}")


def launcher_limits_need(shards: list[list[int]]) -> tuple[int, int]:
    """The launcher's own Limits check (open_ec2_active_findings_scan.sh, after
    the preview): the largest repository against MG_SCAN_TIMEOUT, and each
    shard's ceil(load / 60) + the bootstrap and upload reserves against
    MG_INSTANCE_MAX_MINUTES. The preview exits before printing it, so it is
    recomputed from the preview's own estimates."""
    repo = max((w for shard in shards for w in shard), default=0)
    minutes = max(((sum(shard) + 59) // 60 + reserve_minutes() for shard in shards), default=0)
    return repo, minutes


def reserve_minutes() -> int:
    source = LAUNCHER.read_text()
    return int(weight_generator().launcher_constant(source, "BOOTSTRAP_RESERVE_MINUTES")) + int(
        weight_generator().launcher_constant(source, "UPLOAD_RESERVE_MINUTES"))


def kill_allowance_seconds() -> int:
    """How long past MG_SCAN_TIMEOUT a scan can run: the scan wrapper's own
    `timeout --kill-after=<n>s "$TIMEOUT"` (scripts/oss_scan_simple.sh, launch
    code), read there, not from the policy."""
    found = re.findall(r'timeout --signal=TERM --kill-after=([0-9]+)s "\$TIMEOUT"',
                       (ROOT / "scripts/oss_scan_simple.sh").read_text())
    if len(found) != 1:
        raise ValueError(f"{len(found)} scan timeout lines in scripts/oss_scan_simple.sh")
    return int(found[0])


def timeout_rule_minutes(shards: list[list[int]]) -> tuple[int, int]:
    """OWNER-SCAN-TIMEOUT-14400-2026-11-06 applied by this checker (review 4,
    B6): one repository reaching the owner's timeout cannot outlive its
    instance. Worst case per shard: its lightest repository runs to the
    timeout plus the kill allowance and every other one to its estimate, plus
    the launcher's bootstrap and upload reserves. (minutes, worst shard)."""
    kill, reserves = kill_allowance_seconds(), reserve_minutes()
    worst = [(-(-(sum(shard) - min(shard) + SCAN_TIMEOUT_SECONDS + kill) // 60) + reserves, k)
             for k, shard in enumerate(shards, 1) if shard]
    return max(worst, default=(0, 0))


def check_limits(checks: Checks, limits: dict[str, Any], shards: list[list[int]]) -> tuple[str, str]:
    timeout, minutes = int(limits["MG_SCAN_TIMEOUT"]), int(limits["MG_INSTANCE_MAX_MINUTES"])
    need_repo, need_minutes = launcher_limits_need(shards)
    rule, worst = timeout_rule_minutes(shards)
    problems = []
    if timeout != SCAN_TIMEOUT_SECONDS:
        problems.append(f"MG_SCAN_TIMEOUT {timeout} is not the owner's {SCAN_TIMEOUT_SECONDS} "
                        "(OWNER-SCAN-TIMEOUT-14400-2026-11-06)")
    if minutes < limits["MG_INSTANCE_MAX_MINUTES_minimum"] or minutes < INSTANCE_FLOOR_MINUTES:
        problems.append(f"MG_INSTANCE_MAX_MINUTES {minutes} is below the plan's minimum "
                        f"{limits['MG_INSTANCE_MAX_MINUTES_minimum']} or the floor {INSTANCE_FLOOR_MINUTES} (E-FLEET-22)")
    if minutes < rule:
        problems.append(f"MG_INSTANCE_MAX_MINUTES {minutes} is below the timeout rule's {rule} minutes (S{worst}: its "
                        f"load less its lightest repository, plus the owner's {SCAN_TIMEOUT_SECONDS} s and the scan's "
                        f"{kill_allowance_seconds()} s kill allowance, plus {reserve_minutes()} reserve minutes; "
                        "OWNER-SCAN-TIMEOUT-14400-2026-11-06)")
    if need_repo > timeout or need_minutes > minutes:
        problems.append(f"the launcher's limits check would refuse: needs MG_SCAN_TIMEOUT>={need_repo} and "
                        f"MG_INSTANCE_MAX_MINUTES>={need_minutes}")
    checks.add("limits", not problems, "; ".join(problems) or (
        f"MG_SCAN_TIMEOUT={timeout} and MG_INSTANCE_MAX_MINUTES={minutes} from the plan (minimum "
        f"{limits['MG_INSTANCE_MAX_MINUTES_minimum']}, floor {INSTANCE_FLOOR_MINUTES}, the timeout rule {rule} at "
        f"S{worst}); the launcher's limits check needs {need_repo} s and {need_minutes} min"),
        "plan.json limits, the preview, this checker's timeout rule")
    return str(timeout), str(minutes)


# ── what the launch will use (review 2, B2 and the class behind it) ─────────

def shell_scan(text: str) -> list[tuple[int, str, str]]:
    """Each line with where it is: "code", "comment" (a shell comment line),
    "heredoc" (an unquoted heredoc body: its $ expansions run locally) or
    "literal" (a quoted heredoc body, or a terminator)."""
    lines: list[tuple[int, str, str]] = []
    pending: list[tuple[str, bool, bool]] = []
    for number, line in enumerate(text.split("\n"), 1):
        if pending:
            terminator, strip_tabs, quoted = pending[0]
            if (line.lstrip("\t") if strip_tabs else line) == terminator:
                pending.pop(0)
                lines.append((number, line, "literal"))
            else:
                lines.append((number, line, "literal" if quoted else "heredoc"))
            continue
        if line.lstrip().startswith("#"):
            lines.append((number, line, "comment"))
            continue
        lines.append((number, line, "code"))
        pending += [(m[3], m[1] == "-", bool(m[2])) for m in HEREDOC.finditer(line)]
    return lines


def knob_reads(text: str) -> dict[str, list[str]]:
    """Every MG_* variable the launcher reads from its environment, with each
    expansion as written (the default it falls back to): unescaped $MG_X and
    ${MG_X...} in code and unquoted heredoc bodies (the user data, expanded on
    the operator's machine), not in comments or quoted bodies."""
    reads: dict[str, set[str]] = {}
    for _, line, where in shell_scan(text):
        if where in ("code", "heredoc"):
            for match in KNOB_READ.finditer(line):
                reads.setdefault(match[1] or match[3], set()).add(match[0])
    return {name: sorted(texts) for name, texts in sorted(reads.items())}


def check_launcher(checks: Checks, text: str) -> None:
    """launcher_knobs: the MG_* names the launcher reads are exactly the
    policy's list (launch_expectations.knobs.names), so the preview's and the
    render's child, which drops every listed knob, gets none of the operator's.
    Not a gate on what the launch does: the launch-code digest is (review 3)."""
    recorded = launch_expectations().get("knobs", {}).get("names", [])
    reads = knob_reads(text)
    added, dropped = sorted(set(reads) - set(recorded)), sorted(set(recorded) - set(reads))
    checks.add("launcher_knobs", bool(recorded) and not added and not dropped,
               (f"read by the launcher, not in the policy's list: {added}; " if added else "") +
               (f"listed, no longer read: {dropped}" if dropped else "") or
               f"{len(reads)} MG_* knobs read, each in the policy's list", f"{LAUNCHER_PATH}, launch_expectations.knobs")


def check_preview_values(checks: Checks, preview: dict[str, Any], round_id: str, commit: str, shards: int | None) -> None:
    """preview_all_spot: every shard the preview plans is spot (the owner's
    rule; B2). preview_values: the preview's schema, round, engine, instance
    type and on-demand threshold, and (step 2) its shard count, as expected."""
    expect = launch_expectations().get("preview", {})
    market = expect.get("market", {}).get("value")
    not_spot = [f"{s['shard']} market={s.get('market')}" for s in preview["shards"] if s.get("market") != market]
    checks.add("preview_all_spot", market == "spot" and bool(preview["shards"]) and not not_spot,
               f"not {market}: {', '.join(not_spot[:8])}" + (f" and {len(not_spot) - 8} more" if len(not_spot) > 8
                                                             else "") if not_spot or market != "spot"
               else f"all {len(preview['shards'])} previewed shards are spot", "the preview JSON's market per shard")
    wanted = {"schema_version": expect.get("schema_version", {}).get("value"), "round": round_id, "engine": commit,
              "instance_type": expect.get("instance_type", {}).get("value"),
              "ondemand_min_est_minutes": expect.get("ondemand_min_est_minutes", {}).get("value", "missing")}
    wrong = [f"{key}={preview.get(key)!r} (expected {value!r})" for key, value in wanted.items()
             if preview.get(key) != value]
    if shards is not None and len(preview["shards"]) != shards:
        wrong.append(f"{len(preview['shards'])} shards (expected {shards})")
    checks.add("preview_values", bool(expect) and not wrong, "; ".join(wrong) or (
        "schema, round, engine, instance type, no on-demand threshold" + (f", {shards} shards" if shards else "")
        + " as expected"), "the preview JSON, launch_expectations.preview")


def over_limit_rows(rows: list[dict[str, Any]]) -> dict[str, dict[str, Any]]:
    """The repositories a plan holds over the owner's plan limit, whatever
    time put them there: the manifest's planned_over_limit flag, or a weight
    or uncapped weight over the literal 7,200 s (review 3, B4: a renamed flag
    or another policy limit hides none)."""
    return {r["repo"]: {"repo": r["repo"], "weight_seconds": r["weight_seconds"],
                        "uncapped_seconds": r["uncapped_seconds"], "time_class": r["time_class"],
                        "weight_basis": r["weight_basis"]}
            for r in rows if "planned_over_limit" in r["flags"] or max(
                r["weight_seconds"], r["uncapped_seconds"] or 0) > PLAN_LIMIT_SECONDS}


def check_over_limit(checks: Checks, over: dict[str, dict[str, Any]], accepted: dict[str, str], prior: list[dict[str, Any]] | None,
                     limit: int, what: str) -> list[dict[str, Any]]:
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
                            f"{over[repo]['uncapped_seconds']} s: a new decision for the owner, in a new --out folder "
                            "(after step 1's launch, that means step1 again into a new --out folder)")
    record = [{**over[repo], "reason": reason,
               "accepted_at": recorded[repo]["accepted_at"] if repo in recorded else now()}
              for repo, reason in accepted.items() if repo in over]
    checks.add("over_limit_accepted", not problems, "; ".join(problems) or (
        f"none planned over {limit} s in {what}" if not over else "accepted with the owner's recorded reason: "
        + "; ".join(f"{r['repo']} {r['uncapped_seconds']} s: {r['reason']}" for r in record)),
        f"the manifest's planned_over_limit rows of {what}, --accept-over-limit")
    return record


def corpus_urls() -> list[str]:
    return [str(link) for link in weight_generator().launcher_inputs(LAUNCHER.read_text())[0]]


def list_problems(data: bytes) -> list[str]:
    """The step-1 list as the launcher's MG_REPOS_FILE path must read it: exact
    corpus URLs, one per line, newline-terminated, nothing else; the owner's
    40 lines; no name that collides only in the full corpus."""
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
    if len(lines) != STEP1_INSTANCES:
        problems.append(f"{len(lines)} lines, not the owner's {STEP1_INSTANCES} step-1 instances ({COUNTS_RULING})")
    if not problems:
        problems += collision_problems(urls)
    return problems


def input_digests(manifest: dict[str, Any]) -> dict[str, Any]:
    """The digests that prove what a table was made from (generator N12)."""
    inputs = manifest["inputs"]
    return {"policy": inputs["policy_sha256"], "box_timing": [b["sha256"] for b in inputs["box_timing"]],
            "rounds": [r["sha256"] for r in inputs["files_read"]["rounds"]],
            "attempt": inputs["files_read"]["attempt"]["sha256"],
            "launcher_without_weight_table": inputs["launcher_without_weight_table_sha256"]}


def open_launches(state: dict[str, Any] | None, steps: tuple[str, ...]) -> list[dict[str, Any]]:
    """The launch commands `render` printed from this --out for these steps
    that nobody has said did not run (launches_printed: kept by every rerun)."""
    return [entry for entry in (state or {}).get("launches_printed", [])
            if entry["step"] in steps and not entry.get("not_started")]


def check_no_launch(checks: Checks, state: dict[str, Any] | None, steps: tuple[str, ...], reason: str | None, sub: str,
                    what: str) -> bool:
    """Review 2, L2 and review 3, C7: once `render` printed a launch from this
    --out, a rerun that replaces what the launch reads is refused, unless
    --launch-not-started says (with a reason) that it did not run; the reason
    is recorded on that launch's entry and in the history by the passing rerun,
    and the entry is kept, so a later launch is refused again."""
    printed = open_launches(state, steps)
    if not printed:
        return checks.add("no_launch_printed", True, "no launch printed from this --out that is not recorded as not "
                          "started", "the state's launches_printed")
    last = printed[-1]
    return checks.add("no_launch_printed", bool(reason),
                      f"the launch of {last['round']} (step {last['step']}) was printed at {last['at']}: " + (
                          f"--launch-not-started given ({reason}): this run records it on {len(printed)} launch "
                          "entries and in the history when it passes" if reason else
                          f"a {sub} rerun would replace {what} under a running launch; if no launch ran, say so with "
                          "--launch-not-started REASON, else use a new --out folder only for a new round"),
                      "the state's launches_printed, --launch-not-started")


def mark_not_started(out: Path, state: dict[str, Any], steps: tuple[str, ...], reason: str | None, sub: str) -> None:
    """On a passing rerun with --launch-not-started: the reason on every open
    launch entry of these steps, and one history line (review 3, C7)."""
    printed = open_launches(state, steps)
    if not (reason and printed):
        return
    for entry in printed:
        retire_manifest(out, entry)
        entry.update(not_started=reason, said_at=now(), said_by=sub)
    state.setdefault("history", []).append(
        {"at": now(), "event": f"{sub} rerun after {len(printed)} printed launch(es) of step(s) "
                               f"{'/'.join(steps)}: the launch did not happen: {reason}"})


# ── the launch code, and the owner's values (review 3, B3 and B4) ────────────

TABLE_OPEN, TABLE_CLOSE = b"REPO_WEIGHTS_SEC=(", b")"
TABLE_PLACEHOLDER = (b"REPO_WEIGHTS_SEC=( <the generated weight table: numeric rows and comment lines only, compared "
                     b"with the generator's output by table_reproduced and table_is_regenerated> )")
NUMERIC_ROW_BYTES = re.compile(rb"\s*[0-9]+(?: [0-9]+)*\s*")
COMMENT_LINE_BYTES = re.compile(rb"\s*#.*")


def launcher_partition(data: bytes) -> tuple[bytes, bytes]:
    """The launcher in two parts that together are the whole file (review 4,
    B5): the generator-written block, from its one line REPO_WEIGHTS_SEC=( to
    the first line ) after it, and everything else, every byte, with the block
    replaced by one fixed placeholder line. The block may hold only numeric
    rows and comment lines. Putting the block back in place of the placeholder
    must give the file byte for byte; anything else is refused (ValueError)."""
    lines = data.split(b"\n")
    starts = [i for i, line in enumerate(lines) if line == TABLE_OPEN]
    if len(starts) != 1:
        raise ValueError(f"{len(starts)} lines {TABLE_OPEN.decode()} (the generated table must open on exactly one)")
    start = starts[0]
    end = next((i for i in range(start + 1, len(lines)) if lines[i] == TABLE_CLOSE), None)
    if end is None:
        raise ValueError("the generated table has no closing ')' line")
    bad = [start + 2 + n for n, line in enumerate(lines[start + 1:end])
           if not (NUMERIC_ROW_BYTES.fullmatch(line) or COMMENT_LINE_BYTES.fullmatch(line))]
    if bad:
        raise ValueError(f"line {bad[0]} inside the generated table is neither a numeric row nor a comment line")
    block = b"\n".join(lines[start:end + 1])
    rest = b"\n".join([*lines[:start], TABLE_PLACEHOLDER, *lines[end + 1:]])
    if rest.count(TABLE_PLACEHOLDER) != 1 or rest.replace(TABLE_PLACEHOLDER, block) != data:
        raise ValueError("the hashed part and the table block do not make up the whole file")
    return rest, block


def launch_code_bytes(path: str, data: bytes) -> bytes:
    """A file as the digest reads it: every file whole, the launcher with its
    generated table replaced by the placeholder (launcher_partition)."""
    return launcher_partition(data)[0] if path == LAUNCHER_FILE else data


def code_digest(files: tuple[str, ...]) -> tuple[str, list[tuple[str, str]], list[str]]:
    """One SHA-256 over the files' own digests ("<sha256>  <path>" lines in
    the given order, which is what `shasum -a 256 <files> | shasum -a 256`
    gives from the checkout's root), the per-file digests, and the files
    missing or refused, each with why."""
    rows, missing = [], []
    for path in files:
        try:
            rows.append((path, sha256(launch_code_bytes(path, (ROOT / path).read_bytes()))))
        except (OSError, ValueError) as exc:
            missing.append(f"{path} ({exc})")
    total = "" if missing else sha256("".join(f"{digest}  {path}\n" for path, digest in rows).encode())
    return total, rows, missing


def launch_code_digest() -> tuple[str, list[tuple[str, str]], list[str]]:
    return code_digest(tuple(path for path, _ in LAUNCH_CODE))


def check_launch_code(checks: Checks, given: str, recorded: str | None = None) -> str:
    """launch_code: the checkout's launch code hashes to the digest given on
    the command line (recorded in the campaign monitor from the reviewed
    commit; never read from the checkout), and to step 1's recorded one."""
    total, rows, missing = launch_code_digest()
    problems = []
    if not HEX64.fullmatch(given or ""):
        problems.append(f"--launch-code-sha256 {given!r} is not a lower-case 64-hex SHA-256")
    if missing:
        problems.append(f"missing, unreadable or refused: {missing}")
    elif total != given:
        problems.append(f"the checkout's launch code hashes to {total}, not the given {given}: a launch-code file "
                        "differs from the reviewed commit's (`digest` lists each file's own digest)")
    if recorded is not None and given != recorded:
        problems.append(f"the given digest is not step 1's recorded {recorded}")
    checks.add("launch_code", not problems, "; ".join(problems) or (
        f"{len(rows)} launch-code files hash to {total}, every byte (the launcher's generated table replaced by its "
        "placeholder)" + (", as at step 1" if recorded else "")),
        "the launch-code files, --launch-code-sha256" + (", the state" if recorded is not None else ""))
    return total


def check_checker_code(checks: Checks, given: str) -> bool:
    """Check the planner, its imports, policy and template before dispatch."""
    total, rows, missing = code_digest(CHECKER_CODE)
    problems = []
    if not HEX64.fullmatch(given or ""):
        problems.append(f"--checker-code-sha256 {given!r} is not a lower-case 64-hex SHA-256")
    elif missing:
        problems.append(f"missing or unreadable: {missing}")
    elif total != given:
        problems.append(f"this checker's files hash to {total}, not the given {given}: at least one checker file "
                        "differs from the reviewed commit")
    if problems:
        problems.append("Standard-library imports and digest reads ran. No planning code, runbook subcommand or "
                        "launcher ran. "
                        "The checker reads HEAD for the report and writes it to --json if requested. "
                        "A checker cannot vouch for itself: compare each file with `shasum -a 256` "
                        "(`digest` prints the lines)")
    return checks.add("checker_code", not problems, "; ".join(problems) or (
        f"{len(rows)} checker files hash to {total}, the given digest"), "the checker's own files, "
        "--checker-code-sha256")


def check_owner_values(checks: Checks, policy: dict[str, Any]) -> bool:
    """owner_values: the checkout's policy agrees with the owner's values,
    which are literals in this checker with their rulings."""
    expect = policy.get("launch_expectations", {})
    pairs = (("plan_limit_seconds", policy.get("plan_limit_seconds"), PLAN_LIMIT_SECONDS,
              "OWNER-ALL-SPOT-2H-PER-REPO-2026-11-05"),
             ("scan_timeout_seconds", policy.get("scan_timeout_seconds"), SCAN_TIMEOUT_SECONDS,
              "OWNER-SCAN-TIMEOUT-14400-2026-11-06"),
             ("instance_floor_minutes", policy.get("instance_floor_minutes"), INSTANCE_FLOOR_MINUTES, "E-FLEET-22"),
             ("first_step_max_instances", policy.get("first_step_max_instances"), STEP1_INSTANCES, COUNTS_RULING),
             ("launch_expectations.step2_shards", expect.get("step2_shards", {}).get("value"), STEP2_SHARDS,
              COUNTS_RULING),
             ("launch_expectations.preview.market", expect.get("preview", {}).get("market", {}).get("value"), MARKET,
              "OWNER-ALL-SPOT-2H-PER-REPO-2026-11-05"),
             ("launch_expectations.launch_record.values.market",
              expect.get("launch_record", {}).get("values", {}).get("market"), MARKET,
              "OWNER-ALL-SPOT-2H-PER-REPO-2026-11-05"))
    wrong = [f"{key} is {value!r}, the owner's is {owner!r} ({ruling})" for key, value, owner, ruling in pairs
             if value != owner]
    return checks.add("owner_values", not wrong, "; ".join(wrong) or (
        f"the policy agrees with the owner's {PLAN_LIMIT_SECONDS} s plan limit, {SCAN_TIMEOUT_SECONDS} s scan timeout, "
        f"{INSTANCE_FLOOR_MINUTES}-minute floor, {MARKET} market, {STEP1_INSTANCES} step-1 instances and "
        f"{STEP2_SHARDS} step-2 shards (literals in this checker)"),
        "the checkout's policy, this checker's literals")


# ── repository names and pins (review 4, P2 and the launch plan) ─────────────

def pinned_collision_names() -> list[str]:
    found = re.findall(r'^PINNED_COLLISION_NAMES="([^"]*)"$', LAUNCHER.read_text(), re.M)
    if len(found) != 1:
        raise ValueError(f"{len(found)} PINNED_COLLISION_NAMES lines in the launcher")
    return str(found[0]).split()


def collision_names(urls: list[str]) -> list[str]:
    """The launcher's COLLISION_NAMES for these REPOS: basenames under more
    than one organisation, with PINNED_COLLISION_NAMES (launcher :1086-1100)."""
    owners: dict[str, set[str]] = {}
    for link in urls:
        org, name = link.rsplit("/", 2)[-2:]
        owners.setdefault(name.removesuffix(".git"), set()).add(org)
    return sorted({name for name, orgs in owners.items() if len(orgs) > 1} | set(pinned_collision_names()))


def helper_name(link: str, collisions: list[str]) -> str:
    """The shard helper's name of a repository (run_active_findings_shard.sh
    clone loop and pins check): its basename, org-prefixed when it collides."""
    org, name = link.rsplit("/", 2)[-2:]
    name = name.removesuffix(".git")
    return f"{org}-{name}" if name in collisions else name


def collision_problems(urls: list[str]) -> list[str]:
    """Review 4's launch plan, item 3: a repository whose basename collides in
    the full corpus but not within this list would be named one way in this
    launch and another in the full round."""
    full, within = collision_names(corpus_urls()), collision_names(urls)
    return [f"{link}: its name collides in the full corpus ({' '.join(full)}) but not within this list, so this "
            f"launch would name it {helper_name(link, within)}, the full round {helper_name(link, full)}"
            for link in urls if helper_name(link, full) != helper_name(link, within)]


def pins_reading(data: bytes) -> tuple[str, dict[str, str], str]:
    """A pins file as the launcher reads it (MG_REPO_PINS_FILE block, launcher
    :1050-1065): a non-empty JSON object {name: 40-hex sha}, names of
    [A-Za-z0-9._-]; its value is the SHA-256 of the sorted "name sha" lines,
    newline-terminated. (value, pins, problem)."""
    try:
        raw = json.loads(data.decode("utf-8"))
    except ValueError as exc:
        return "", {}, f"not JSON: {exc}"
    if not isinstance(raw, dict) or not raw:
        return "", {}, "not a non-empty JSON object"
    bad = [f"{name}: {sha!r}" for name, sha in raw.items() if not isinstance(sha, str) or not SHA.fullmatch(sha)
           or not re.fullmatch(r"[A-Za-z0-9._-]+", name)]
    if bad:
        return "", {}, f"not name: 40-hex pairs the launcher accepts: {bad[:4]}"
    return sha256("".join(f"{name} {sha}\n" for name, sha in sorted(raw.items())).encode()), raw, ""


def state_pins(state: dict[str, Any]) -> dict[str, Any]:
    return state.get("repo_pins") or {}


def check_pins_copy(checks: Checks, state: dict[str, Any]) -> tuple[str, dict[str, str]]:
    """repo_pins_unchanged: the copy step1 made hashes as recorded (every
    later step re-hashes it). (the launcher's value or "none", the pins)."""
    pins = state_pins(state)
    if "none" in pins:
        checks.add("repo_pins_unchanged", True, f"no repository pins, the owner's recorded decision: {pins['none']}",
                   "the state")
        return "none", {}
    copy = Path(pins.get("copy", ""))
    data = copy.read_bytes() if copy.is_file() else b""
    value, read, _ = pins_reading(data)
    ok = bool(pins) and sha256(data) == pins.get("file_sha256") and value == pins.get("value")
    checks.add("repo_pins_unchanged", ok, f"{copy}: file SHA-256 {pins.get('file_sha256')}, the launcher's value "
               f"{value}, as step1 recorded" if ok else f"{copy}: SHA-256 {sha256(data)}, recorded "
               f"{pins.get('file_sha256')}: the pins copy changed or is missing; a new --out folder", str(copy))
    # On a failure the recorded value stands for the checks that compare with
    # it: this one has failed, and nothing is printed.
    return pins.get("value", "unverified"), read


def check_pins_cover(checks: Checks, pins: dict[str, str], value: str, urls: list[str], what: str) -> None:
    """repo_pins_cover: every repository of the step's plan has a pin under the
    shard helper's name (the instances refuse a shard otherwise)."""
    if value == "none":
        checks.add("repo_pins_cover", True, "no pins: the instances clone each repository's default-branch head",
                   "the state")
        return
    names = collision_names(corpus_urls())
    missing = [f"{helper_name(u, names)} ({u})" for u in urls if helper_name(u, names) not in pins]
    checks.add("repo_pins_cover", bool(urls) and not missing,
               f"{len(missing)} of {what}'s {len(urls)} repositories have no pin: {missing[:6]}" if missing else
               f"every one of {what}'s {len(urls)} repositories has a pin under the shard helper's name "
               f"(collision names {' '.join(names)} org-prefixed)", "the pins copy, the plan")


def check_round_binds(checks: Checks, round_id: str, sha: str, what: str) -> bool:
    """round_id_binds_commit (review 4's launch plan, item 1): the round id
    holds the first nine characters of the commit, the readout's
    round_name_binds_sha (scripts/audit/round_readout.py)."""
    ok = bool(SHA.fullmatch(sha)) and sha[:9] in round_id
    return checks.add("round_id_binds_commit", ok, f"{round_id!r} {'holds' if ok else 'does NOT hold'} {sha[:9]}, "
                      f"the first nine characters of {what} (the readout's round_name_binds_sha)",
                      "the argument, scripts/audit/round_readout.py")


def step1_pins(checks: Checks, args: argparse.Namespace, regen: Path, final: Path, urls: list[str]) -> dict[str, Any]:
    """repo_pins and repo_pins_cover at step 1 (review 4, C): with --repo-pins,
    the file hashes to the given SHA-256 (the monitor's), the launcher would
    accept it, and its copy under <out>/step1 is what every launch reads and
    every later step re-hashes; with --no-repo-pins, the owner's reason."""
    if args.no_repo_pins is not None:
        checks.add("repo_pins", True, f"no repository pins, the owner's recorded decision: {args.no_repo_pins}",
                   "--no-repo-pins")
        check_pins_cover(checks, {}, "none", urls, "the step-1 list")
        return {"none": args.no_repo_pins}
    source = args.repo_pins.resolve()
    data = source.read_bytes() if source.is_file() else b""
    value, pins, problem = pins_reading(data)
    given = args.repo_pins_sha256
    problems = []
    if not source.is_file():
        problems.append(f"{source} is missing")
    elif not HEX64.fullmatch(given or ""):
        problems.append(f"--repo-pins-sha256 {given!r} is not a lower-case 64-hex SHA-256")
    elif sha256(data) != given:
        problems.append(f"{source} hashes to {sha256(data)}, not the given {given} (the monitor's)")
    elif problem:
        problems.append(f"{source}: {problem}, which the launcher refuses")
    copy = final / "repo_pins.json"
    if not checks.add("repo_pins", not problems, "; ".join(problems) or (
            f"{source}: SHA-256 {given} as given, {len(pins)} pins, the launcher's value {value}; copied to {copy}, "
            "which every launch reads and every later step re-hashes"), "--repo-pins, --repo-pins-sha256"):
        checks.skip("repo_pins_cover", "not read: the pins file failed its check")
        return {}
    copied = regen / "repo_pins.json"
    copied.write_bytes(data)
    copied.chmod(0o444)
    check_pins_cover(checks, pins, value, urls, "the step-1 list")
    return {"source": str(source), "file_sha256": given, "copy": str(copy), "value": value, "count": len(pins)}


def read_fleet_audit(path: Path, wanted: str) -> tuple[bytes, dict]:
    data = path.read_bytes()
    if sha256(data) != wanted:
        raise ValueError("fleet audit SHA-256 differs from the reviewed value")
    return data, fleet_assignment_module().object_from_bytes(data)


def checked_fleet_plan(checks: Checks, work: Path, audit_path: Path, wanted: str, pins: dict[str, str],
                       partial: dict[str, Any] | None = None, *,
                       stage1_health: dict[str, str] | None = None) -> dict[str, Any] | None:
    """Produce the checked forecast using a hash-bound audit and owned Stage 1 receipts."""
    try:
        data, audit = read_fleet_audit(audit_path, wanted)
        fleet = fleet_assignment_module()
        source = LAUNCHER.read_text()
        policy = json.loads(POLICY.read_text())
        generator = weight_generator()
        corpus, _, slots = generator.launcher_inputs(source)
        urls, names = fleet.audited_repos(audit, corpus, generator.pinned_collision_names(source), slots)
        if pins != fleet.pins_for(audit, urls, names):
            raise ValueError("repository pins must exactly match the audited names and source commits")
        plan = generator.scoped_fleet_plan(source, policy, audit, partial, stage1_health=stage1_health)
        if stage1_health is not None:
            plan["step1_measurements"] = sum(row["time_class"] in ("completed", "lower_bound") for row in plan["repos"])
    except (OSError, ValueError, KeyError, TypeError) as exc:
        checks.add("fleet_audit", False, f"{audit_path}: {exc}", str(audit_path))
        return None
    audit_copy = work / "fleet-audit.json"
    audit_copy.write_bytes(data)
    audit_copy.chmod(0o444)
    plan_bytes = (json.dumps(plan, indent=2) + "\n").encode()
    for name in ("weights.json", "plan.json"):
        (work / name).write_bytes(plan_bytes)
    checks.add("fleet_audit", True, f"{len(urls)} exact pinned repositories, {len(audit['singletons'])} singletons, "
               f"{len(audit['excluded'])} explicit exclusions, {plan['step1_measurements']} Stage 1 timing records",
               str(audit_path))
    return plan


def check_source_transports(checks: Checks, work: Path, audit: dict, census_path: Path | None,
                            stores_path: Path | None) -> bool:
    transports = audit.get("source_transports", {})
    if not transports and census_path is None and stores_path is None:
        return True
    if not transports or census_path is None:
        return checks.add("source_transports", False,
                          "the fleet audit's source_transports and --source-address-census go together")
    from scripts.ec2 import check_corpus_addresses, pinned_source_transport

    try:
        fleet = fleet_assignment_module()
        data = census_path.read_bytes()
        corpus = "".join(f"{url}\n" for url in corpus_urls()).encode()
        observed = check_corpus_addresses.selected_observations(
            fleet.object_from_bytes(data), corpus, set(transports))
        stores = fleet.object_from_bytes(stores_path.read_bytes()) if stores_path else None
        verified = {}
        for url, source in transports.items():
            with tempfile.TemporaryDirectory() as scratch:
                pinned_source_transport.materialize(url, source, Path(scratch) / "source", stores=stores)
            verified[url] = {"canonical_address": observed[url], "verified_transport": source,
                             "verification_via": "local_bare_store" if stores is not None else "https"}
        receipt = work / "source-transport-preflight.json"
        receipt.write_text(json.dumps({"census_sha256": sha256(data), "results": verified}, indent=2) + "\n")
    except (OSError, ValueError, TypeError, KeyError, subprocess.TimeoutExpired) as exc:
        return checks.add("source_transports", False, str(exc), str(census_path))
    detail = "; ".join(f"{url}: canonical {observed[url]['status']} {observed[url]['http_status']}, "
                       f"verified {row['verification_via']} donor at {transports[url]['commit']}"
                       for url, row in verified.items())
    return checks.add("source_transports", True, detail, str(receipt))


def seal_assignment(checks: Checks, path: Path, plan: dict[str, Any], step: str, commit: str,
                    round_id: str, final: Path | None = None) -> dict[str, str]:
    audit = plan["audit"]
    if step == "2" and "stage2_reservations" in plan:
        audit = {**audit, "stage2_reservations": plan["stage2_reservations"]}
    value = fleet_assignment_module().assignment(
        audit, plan["weights"][step], plan["members"][step], step, commit, round_id)
    data = (json.dumps(value, sort_keys=True, indent=2) + "\n").encode()
    try:
        if path.exists():
            if path.read_bytes() != data:
                # Stage 2 seals per --round2 under this --out, before its preview.
                raise ValueError("accepted assignment differs; " + (
                    "use a fresh --round2 (this --out keeps the Stage 1 state)" if step == "2"
                    else "use a fresh round and output folder"))
        else:
            with path.open("xb") as stream:
                stream.write(data)
            path.chmod(0o444)
    except (OSError, ValueError) as exc:
        checks.add("fleet_assignment", False, f"{path}: {exc}", str(path))
        return {}
    digest = sha256(data)
    checks.add("fleet_assignment", True, f"stage {step}, {len(value['shards'])} slots, SHA-256 {digest}", str(path))
    return {"copy": str(final or path), "file_sha256": digest}


def assignment_values(record: dict[str, str]) -> dict[str, str]:
    return ({"MG_FLEET_ASSIGNMENT": record["copy"], "MG_FLEET_ASSIGNMENT_SHA256": record["file_sha256"]}
            if record else {})


def assignment_problem(record: dict[str, str]) -> str:
    if record:
        path = Path(record["copy"])
        if not path.is_file() or file_sha(path) != record["file_sha256"]:
            return f"{path} differs from the accepted fleet assignment"
    return ""


# ── step 1 ───────────────────────────────────────────────────────────────────

def step1(args: argparse.Namespace) -> tuple[Checks, dict[str, Any]]:
    checks = Checks()
    report: dict[str, Any] = {"commands": [], "accepted": [], "notes": [], "worktree": worktree_recipe()}
    out = args.out.absolute()
    if not check_out_location(checks, out):
        return checks, report
    out = out.resolve()
    check_modules(checks)
    fleet_path = getattr(args, "fleet_audit", None)
    inputs: dict[str, Any] = (
        {"fleet_audit": str(fleet_path.resolve()), "sha256": args.fleet_audit_sha256} if fleet_path else
        {"rounds": [str(p.resolve()) for p in args.round], "attempt": str(args.attempt.resolve()),
         "box_timing": [str(p.resolve()) for p in args.box_timing]})
    # Review 4, C: the pins decision is on the command line, never a default.
    choice = ({"source": str(args.repo_pins.resolve()), "file_sha256": args.repo_pins_sha256}
              if args.repo_pins else {"none": args.no_repo_pins})
    state, problem = load_state(out) if out.is_dir() else (None, "")
    if problem:
        checks.add("state", False, problem, "the state file")
    elif state is not None:
        recorded_choice = {k: v for k, v in state_pins(state).items() if k in ("source", "file_sha256", "none")}
        differ = [f"{k} {v!r} (state: {w!r})" for k, v, w in (
            ("round1", args.round1, state.get("round1")), ("commit", args.commit, state.get("commit")),
            ("subnet_spread", args.subnet_spread, state.get("subnet_spread")), ("inputs", inputs, state.get("inputs")),
            ("checkout", str(ROOT), state.get("checkout")),
            ("checker_code_sha256", GIVEN["checker_code_sha256"], state.get("checker_code_sha256")),
            ("repository pins", choice, recorded_choice)) if v != w]
        checks.add("state", not differ, "; ".join(f"{d} differs from the state file; a new value needs a new "
                                                 "--out folder" for d in differ) or "the same values as the state file",
                   "the state file")
    else:
        checks.add("state", True, "no state file yet: this run writes it when every check passes", "the state file")
    check_no_launch(checks, state, ("1", "2"), args.launch_not_started, "step1",
                    f"{out / 'step1'} (the list the launch and its recovery read) and drop the later sections")
    if fleet_path and state and (issue := assignment_problem(state.get("step1", {}).get("assignment", {}))):
        checks.add("fleet_assignment_unchanged", False, issue, "the existing Stage 1 assignment")
        return checks, report
    check_round_id(checks, "round_id", args.round1)
    checks.add("commit_form", bool(SHA.fullmatch(args.commit)), f"{args.commit!r}: a full lower-case 40-hex SHA",
               "the argument")
    check_round_binds(checks, args.round1, args.commit, "the commit both steps scan")
    check_head(checks, args.commit)
    check_clean(checks)
    check_on_origin(checks, args.commit)
    launch_code = check_launch_code(checks, args.launch_code_sha256)
    policy = json.loads(POLICY.read_text())
    check_owner_values(checks, policy)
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
    final = out / "step1"
    assignment: dict[str, str] = {}
    if fleet_path:
        regen = pending(out, "step1")
        pins_path = args.repo_pins.resolve()
        try:
            pins = fleet_assignment_module().object_from_bytes(pins_path.read_bytes())
        except (OSError, ValueError) as exc:
            checks.add("repo_pins", False, str(exc), str(pins_path))
            return checks, report
        plan = checked_fleet_plan(checks, regen, Path(inputs["fleet_audit"]), inputs["sha256"], pins)
        if plan is None or not check_source_transports(
            checks, regen, plan["audit"], args.source_address_census, args.source_stores
        ):
            return checks, report
        manifest, digests = plan, {"fleet_audit": inputs["sha256"]}
        (regen / "step1_repos.txt").write_text("".join(f"{row['url']}\n" for row in plan["step1"]["repos"]))
        assignment = seal_assignment(checks, regen / "fleet-assignment.json", plan, "1", args.commit, args.round1,
                                     final / "fleet-assignment.json")
        if not assignment:
            return checks, report
        summary = []
    else:
        missing = [p for p in (*inputs["rounds"], inputs["attempt"]) if not Path(p).is_dir()] + [
            p for p in inputs["box_timing"] if not Path(p).is_file()]
        if not checks.add("inputs_exist", not missing and bool(inputs["box_timing"]),
                          f"missing: {missing}" if missing else
                          f"{len(inputs['rounds'])} round-1057 folders, the attempt, {len(inputs['box_timing'])} box file(s)",
                          "--round, --attempt, --box-timing"):
            return checks, report
        regen = pending(out, "step1")
        done = run_generator(regen, out, inputs, ["--step1-repos", str(regen / "step1_repos.txt")])
        why = generator_problem(done, regen)
        if not checks.add("regenerate", not why, why or f"the generator ran (its files: {final} once every check passes; "
                          f"{regen} while one fails)", "the checkout's generator, policy and launcher; the inputs"):
            return checks, report
        manifest = json.loads((regen / "weights.json").read_text())
        plan = json.loads((regen / "plan.json").read_text())
        digests = input_digests(manifest)
        summary = [line for line in done.stdout.splitlines() if line.startswith("# ")]
    recorded = (state or {}).get("step1", {}).get("inputs_digest")
    checks.add("inputs_unchanged", recorded in (None, digests),
               "the first step1 of this state" if recorded is None else (
                   "the input files hash as at the recorded step1" if recorded == digests else
                   f"changed since the recorded step1: {sorted(k for k in digests if digests[k] != recorded.get(k))}; "
                   "a new --out folder"), "the manifest's inputs.files_read against the state")
    if not fleet_path:
        same = (regen / "launcher.sh").read_bytes() == LAUNCHER.read_bytes()
        checks.add("table_reproduced", same,
                   f"the regenerated launcher {'equals' if same else 'DIFFERS FROM'} the checkout's byte for byte "
                   f"(sum {manifest['total_weight_seconds']} s, table SHA-256 {manifest['weights_sha256']})",
                   f"{regen / 'launcher.sh'} against {LAUNCHER_PATH}")
    check_launcher(checks, LAUNCHER.read_text())
    listed = (args.step1_list or regen / "step1_repos.txt").resolve()
    shown = args.step1_list.resolve() if args.step1_list else final / "step1_repos.txt"  # where it is after a pass
    data = listed.read_bytes() if listed.is_file() else b""
    problems = list_problems(data) if listed.is_file() else [f"{listed} missing"]
    count = data.count(b"\n")
    checks.add("step1_list_format", not problems,
               "; ".join(f"{listed}: {p}" for p in problems) or f"{shown}: {count} exact corpus URLs, the owner's "
               f"{STEP1_INSTANCES} ({COUNTS_RULING}); no name that collides only in the full corpus", str(shown))
    generated = (regen / "step1_repos.txt").read_bytes()
    checks.add("step1_list_is_generated", data == generated,
               "the list equals the regenerated step-1 list" if data == generated else
               "the list differs from the regenerated step-1 list " + str(regen / "step1_repos.txt"),
               str(listed))
    urls = data.decode(errors="replace").split("\n")[:-1]
    pins_record = step1_pins(checks, args, regen, final, urls)
    names = {r["name"] for r in plan["step1"]["repos"]}
    over = over_limit_rows([r for r in manifest["repos"] if r["repo"] in names])
    acceptances = check_over_limit(checks, over, dict(args.accept_over_limit),
                                   (state or {}).get("step1", {}).get("accepted_over_limit"),
                                   PLAN_LIMIT_SECONDS, "the step-1 plan")
    values = {"MG_REPOS_FILE": str(listed), "MG_NUM_SHARDS": str(len(urls)), "MG_SCAN_BRANCH": args.commit,
              "MG_SCAN_TIMEOUT": str(plan["step1"]["limits"]["MG_SCAN_TIMEOUT"]),
              "MG_INSTANCE_MAX_MINUTES": str(plan["step1"]["limits"]["MG_INSTANCE_MAX_MINUTES"]),
              "MG_SCAN_SUBNET_SPREAD": args.subnet_spread,
              **({"MG_REPO_PINS_FILE": str(regen / "repo_pins.json")} if "copy" in pins_record else {})}
    if assignment:
        values.pop("MG_REPOS_FILE")
        values.pop("MG_NUM_SHARDS")
        values.update(assignment_values({**assignment, "copy": str(regen / "fleet-assignment.json")}))
    # M1: the launcher is started only on the verified checkout and round id.
    if not checks.passed("round_id", "commit_form", "checkout_commit", "checkout_clean", "launch_code"):
        checks.skip("preview", "not started: the checkout, its launch code or the round id failed a check above, and "
                    "the launcher is never run on an unverified checkout")
        return checks, report
    if problems or not checks.passed("repo_pins"):
        checks.skip("preview", "not started: the step-1 list or the repository pins failed a check above")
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
    check_preview_values(checks, preview, args.round1, args.commit, None)
    timeout, minutes = check_limits(checks, plan["step1"]["limits"], [[r["estimate_seconds"] or 0] for r in rows])
    report.update({
        "table": {"sum_seconds": manifest["total_weight_seconds"], "weights_sha256": manifest["weights_sha256"]},
        "step1": {"instances": len(urls), "limits": plan["step1"]["limits"], "cost_usd": plan["step1"]["cost_usd"],
                  "never_reached_left_unmeasured": plan["step1"].get("never_reached_left_unmeasured", [])},
        "preview_plan": str(final / "preview.json"),
        "repo_pins": pins_record,
        "summary": summary,
    })
    if not checks.ok:
        report["preview_plan"] = str(regen / "preview.json")
        return checks, report
    # The given list, if any, matched the generated bytes. Launch from the
    # read-only copies under --out so the operator's inputs need not stay put.
    if state:
        mark_not_started(out, state, ("1", "2"), args.launch_not_started, "step1")
    (regen / "step1_repos.txt").chmod(0o444)
    promote(out, "step1")
    listed = final / "step1_repos.txt"
    launch = {**values, "MG_REPOS_FILE": str(listed), "MG_SCAN_TIMEOUT": timeout, "MG_INSTANCE_MAX_MINUTES": minutes,
              **({"MG_REPO_PINS_FILE": pins_record["copy"]} if "copy" in pins_record else {})}
    if assignment:
        launch.pop("MG_REPOS_FILE")
        launch.update(assignment_values(assignment))
        report["fleet_assignment"] = assignment
    report["accepted"] = acceptances
    report["commands"] = render_block(launch, args.round1, out, "1", launch_code)
    report["notes"] = [NO_MARKER_NOTE, LAUNCHER_HINT_NOTE]
    invalidated = [section for section in ("between", "step2", "after") if section in (state or {})]
    events = [{"at": now(), "event": "step1 rerun dropped " + ", ".join(invalidated)}] if invalidated else []
    state = {"schema_version": STATE_SCHEMA, "round1": args.round1, "commit": args.commit,
             "subnet_spread": args.subnet_spread, "inputs": inputs, "out": str(out), "checkout": str(ROOT),
             "history": [*(state or {}).get("history", []), *events],
             "launches_printed": (state or {}).get("launches_printed", []),
             "instance_receipts": (state or {}).get("instance_receipts", {}),
             "launch_code_sha256": launch_code, "launch_code_files": dict(launch_code_digest()[1]),
             "checker_code_sha256": GIVEN["checker_code_sha256"], "repo_pins": pins_record,
             **({"fleet_audit": {"copy": str(final / "fleet-audit.json"), "file_sha256": inputs["sha256"],
                                 **({"split_reservations": True} if "stage2_reservations" in plan else {})}}
                if assignment else {}),
             "step1": {**({"assignment": assignment} if assignment else {}),
                 "checked_at": now(), "list": str(listed), "list_sha256": sha256(data), "list_count": len(urls),
                 "manifest": str(final / "weights.json"), "manifest_sha256": file_sha(final / "weights.json"),
                 "plan": str(final / "plan.json"), "plan_sha256": file_sha(final / "plan.json"),
                 "table_sha256": manifest["weights_sha256"], "launcher_sha256": file_sha(LAUNCHER),
                 "limits": {"MG_SCAN_TIMEOUT": timeout, "MG_INSTANCE_MAX_MINUTES": minutes},
                 "inputs_digest": digests, "accepted_over_limit": acceptances, "values": launch}}
    if invalidated:
        report["notes"].append(f"this step1 run dropped the state's {', '.join(invalidated)} section(s): run them "
                               "again")
    save_state(out, state)
    return checks, report


# ── between the steps ────────────────────────────────────────────────────────

def derived_launch_values(state: dict[str, Any], step: str) -> dict[str, str]:
    """A step's launch values, derived again from the state's commit, subnet
    spread, hash-checked list or plan limits, the owner's timeout and the pins
    copy (review 4, merge condition 3): what step1 and step2 printed, and what
    render, a recovery and after must use."""
    section = state["step1"] if step == "1" else state["step2"]
    values = {"MG_SCAN_BRANCH": state["commit"], "MG_SCAN_TIMEOUT": str(SCAN_TIMEOUT_SECONDS),
              "MG_INSTANCE_MAX_MINUTES": str(section["limits"]["MG_INSTANCE_MAX_MINUTES"]),
              "MG_SCAN_SUBNET_SPREAD": state["subnet_spread"]}
    assignment = section.get("assignment")
    if assignment:
        values.update(assignment_values(assignment))
    elif step == "1":
        values = {"MG_REPOS_FILE": state["step1"]["list"], "MG_NUM_SHARDS": str(state["step1"]["list_count"]),
                  **values}
    copy = state_pins(state).get("copy")
    return {**values, **({"MG_REPO_PINS_FILE": copy} if copy else {})}


def launch_input_hashes(state: dict[str, Any], step: str) -> dict[str, str]:
    """Local files that the printed launch passes to the launcher to read."""
    hashes = {state["step1"]["list"]: state["step1"]["list_sha256"]} if step == "1" else {}
    assignment = state.get(f"step{step}", {}).get("assignment")
    if assignment:
        hashes[assignment["copy"]] = assignment["file_sha256"]
    pins = state_pins(state)
    if "copy" in pins:
        hashes[pins["copy"]] = pins["file_sha256"]
    return hashes


def read_launch_hashes(paths: Iterable[str]) -> tuple[dict[str, str], list[str]]:
    hashes, problems = {}, []
    for name in paths:
        try:
            hashes[name] = file_sha(Path(name))
        except OSError as exc:
            problems.append(f"{name}: {exc}")
    return hashes, problems


def manifest_bytes(hashes: dict[str, str]) -> bytes:
    rows = []
    for filename, digest in sorted(hashes.items()):
        escaped = filename.replace("\\", "\\\\").replace("\n", "\\n")
        prefix = "\\" if escaped != filename else ""
        rows.append(f"{prefix}{digest}  {escaped}\n")
    return os.fsencode("".join(rows))


def retire_manifest(out: Path, entry: dict[str, Any]) -> None:
    manifest = out / entry["manifest"]
    if manifest.is_file():
        manifest.replace(manifest.with_suffix(".retired"))


def replace_launches(out: Path, state: dict[str, Any], entry: dict[str, Any]) -> None:
    kind = ("step", "round", "shard")
    for old in state.get("launches_printed", []):
        if not old.get("not_started") and not old.get("replaced") and all(old[k] == entry[k] for k in kind):
            retire_manifest(out, old)
            log = Path(old["log"])
            old.update(replaced=entry["generation"], replaced_without_log=not (log.is_file() and log.stat().st_size))


def check_launch_manifests(checks: Checks, out: Path, launches: list[dict[str, Any]]) -> None:
    if not launches:
        return
    problems = []
    files: dict[str, str] = {}
    for launch in launches:
        path = out / launch["manifest"]
        if launch.get("replaced"):
            path = path.with_suffix(".retired")
        expected = launch["files_sha256"]
        try:
            if path.read_bytes() != manifest_bytes(expected):
                problems.append(f"{path} changed since render")
        except OSError as exc:
            problems.append(f"{path}: {exc}")
        for file, digest in expected.items():
            if files.setdefault(file, digest) != digest:
                problems.append(f"{file}: verified launches recorded different hashes")
    actual, unreadable = read_launch_hashes(files)
    problems += unreadable
    problems.extend(f"{name} changed since render" for name in actual if files[name] != actual[name])
    checks.add("launch_manifest", not problems, "; ".join(problems) or
               f"{len(launches)} logged launch manifests and {len(files)} input files hash as recorded",
               "the logged launch generations and their input files")


def step1_launch_values(state: dict[str, Any]) -> dict[str, str]:
    return derived_launch_values(state, "1")


def step2_launch_values(state: dict[str, Any]) -> dict[str, str]:
    return derived_launch_values(state, "2")


def shard_map(urls: list[str]) -> str:
    """The launcher's map of a shard: the SHA-256 of its URLs, one per line."""
    return sha256("".join(f"{u}\n" for u in urls).encode())


IDENTITY = ("round", "shard", "expected", "engine", "map")  # what the launcher's recovery binds


def launch_wanted(round_id: str, k: int, urls: list[str], commit: str, subnet_spread: str,
                  pins_value: str = "none") -> dict[str, str]:
    """What a shard's _LAUNCH must say: its identity, the subnet spread the
    state records for both steps, the launch values the policy pins
    (launch_expectations.launch_record: spot, no threshold, ...), and the
    repository pins' value from the state ("none" without pins)."""
    pinned = launch_expectations().get("launch_record", {}).get("values") or {
        "launch_record": "missing from launch_expectations"}
    return {"round": round_id, "shard": f"S{k}", "expected": str(len(urls)), "engine": commit, "map": shard_map(urls),
            "subnet_spread": subnet_spread, **pinned, "repo_pins_sha256": pins_value}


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
            message, _ = weight_generator().terminal_marker_message(read_bytes_text(folder / marker), folder / marker)
        except ValueError:
            continue
        prior = [value for key, value in weight_generator()._key_values(message) if key == "attempt"]
        for old in prior:
            archived = folder / f"attempt-{old}-{ARCHIVES[marker]}" / marker
            if old != attempt and archived.is_file() and archived.read_bytes() == (folder / marker).read_bytes():
                stale.append((marker, old))
                break
    return stale


def pinned_commit_problems(folder: Path, k: int, urls: list[str], attempt: str, done: bool,
                           pins: tuple[str, dict[str, str]], *, verified: set[str] | None = None) -> list[str]:
    """Review 4, C: with pins, every commit a shard recorded in its
    repo_shas.json (the root one a finished shard publishes, and its own
    attempt's) is its repository's pin, and a finished shard recorded one for
    every repository it holds."""
    value, pinned = pins
    if value == "none":
        return []
    names = [helper_name(u, collision_names(corpus_urls())) for u in urls]
    files = [folder / "repo_shas.json", *sorted(folder.glob(f"attempt-{attempt}-*/repo_shas.json"))]
    problems = []
    for path in files:
        if not path.is_file():
            continue
        try:
            recorded = weight_generator().repository_shas(path.read_bytes(), Path(path.relative_to(folder)))
        except (OSError, ValueError) as exc:
            problems.append(f"S{k} {exc}")
            continue
        problems += [f"S{k} {path.relative_to(folder)}: {name} at {sha}, pinned {pinned.get(name)}"
                     for name, sha in sorted(recorded.items()) if pinned.get(name) != sha]
        if verified is not None:
            verified.update(name for name in names if name in recorded and recorded[name] == pinned.get(name))
        if path == files[0] and done:
            problems += [f"S{k} repo_shas.json records no commit for {name}" for name in names if name not in recorded]
    if done and not files[0].is_file():
        problems.append(f"S{k}: _DONE without repo_shas.json, so its scanned commits are unknown")
    return problems


def read_shard(folder: Path, k: int, urls: list[str], round_id: str, commit: str, subnet_spread: str,
               recover: tuple[dict[str, str], Path, str, str] | str,
               pins: tuple[str, dict[str, str]] = ("none", {}), *, assignment_sha: str | None = None) -> dict[str, Any]:
    """One shard folder of either step against its launch: what holds, what
    the launcher's MG_ONLY_SHARDS recovery would need when something does not,
    and whether the shard is recoverable (its _LAUNCH identity holds and its
    one marker, _FAILED, _UPLOAD_FAILED or _SPOT_INTERRUPTED, names that
    launch). recover: the step's launch values and --out, or why a recovery
    command is withheld (review 2, C2). pins: the state's value and pins."""
    result: dict[str, Any] = {"shard": f"S{k}", "url": urls[0] if len(urls) == 1 else urls, "problems": [], "kinds": [],
                    "engines": [], "recovery": None, "markers": [], "wrong": {}, "recoverable": False,
                    "launch": None, "rows": [], "pin_problems": [], "verified_sources": set(), "folder": folder}
    decision = "a decision for the owner, recorded in the monitor (the launcher's recovery refuses it too)"

    def problem(kind: str, text: str) -> None:
        result["problems"].append(text)
        result["kinds"].append(kind)

    generator = weight_generator()
    collisions = collision_names(corpus_urls())
    names = [helper_name(url, collisions) for url in urls]
    result["source_pins"] = {name: pins[1][name] for name in names if name in pins[1]}
    conflicts = generator.report_path_conflicts(names)
    if conflicts:
        problem("launch_records", f"shard map has conflicting report paths: {conflicts}")
        return result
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
    launch = dict(generator._key_values(launch_text))
    result["launch"] = launch
    result["engines"].append(("_LAUNCH", launch.get("engine")))
    # market=spot and the other pinned values: the owner's rules, as the launch recorded them.
    wanted = launch_wanted(round_id, k, urls, commit, subnet_spread, pins[0])
    result["wrong"] = {key: (launch.get(key), value) for key, value in wanted.items() if launch.get(key) != value}
    assignment_key = "fleet_assignment_sha256"
    if launch.get(assignment_key) != assignment_sha:
        result["wrong"][assignment_key] = (launch.get(assignment_key), assignment_sha)
    wrong = [f"{key}={got!r} (expected {value})" for key, (got, value) in result["wrong"].items()]
    identity = launch_text.startswith("LAUNCH ") and not set(result["wrong"]) & {*IDENTITY, assignment_key} and bool(
        generator.ATTEMPT_TIME.fullmatch(launch.get("attempt", "")))
    if not identity or wrong:
        problem("launch_records", "_LAUNCH is not this launch's: " + ", ".join(
            wrong or [f"attempt {launch.get('attempt')!r} not in the launcher's <UTC>-<pid> form"]))
    attempt = launch.get("attempt", "")
    markers = [name for name in generator.TERMINAL_MARKERS if (folder / name).is_file()]
    result["markers"] = markers
    if generator.MIXED_MARKER not in markers and generator.ATTEMPT_TIME.fullmatch(attempt):
        result["pin_problems"] = pinned_commit_problems(folder, k, urls, attempt, markers == ["_DONE"], pins,
                                                        verified=result["verified_sources"])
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
    if marker == generator.MIXED_MARKER:
        try:
            if not identity or wrong:
                raise ValueError(f"{folder / marker}: _LAUNCH does not match the checked plan")
            mixed, status, shas = generator.read_mixed_shard(folder, launch, urls, names)
        except (OSError, ValueError) as exc:
            problem("markers_of_launch", str(exc))
            result["recovery"] = f"S{k}: {marker} is unconfirmed: {decision}"
            return result
        value, pinned = pins
        if value != "none":
            result["pin_problems"] = [f"S{k} {marker} repo_shas.json: {name} at {sha}, pinned {pinned.get(name)}"
                                      for name, sha in sorted(shas.items()) if pinned.get(name) != sha]
            result["verified_sources"].update(name for name, sha in shas.items() if sha == pinned.get(name))
        result.update({"message": mixed["message"].strip(), "rows": status["repos"],
                       "published": mixed["counts"]["published"], "mixed_counts": mixed["counts"]})
        held = [row["name"] for row in mixed["repos"] if row["outcome"] == "held"]
        unavailable = [row["name"] for row in mixed["repos"] if row["outcome"] == "unavailable"]
        result["recovery"] = (f"S{k}: {marker}: {mixed['counts']['scanned']} scanned, {mixed['counts']['published']} "
                              f"published, held {held}, unavailable {unavailable}. Use a fresh supplement with the "
                              "same engine and repository pins, and record any owner-approved exclusions.")
        return result
    try:
        message, _ = generator.terminal_marker_message(read_bytes_text(folder / marker), folder / marker)
        if marker == "_DONE":
            generator.public_report_corpus.validate_done_repo_shas(
                message, lambda key: (folder / key).read_bytes(),
            )
    except (OSError, ValueError) as exc:
        problem("markers_of_launch", str(exc))
        result["recovery"] = f"S{k}: {marker} is not a valid marker: {decision}"
        return result
    result["message"] = message.strip()
    values = generator._key_values(message)
    result["reason"] = dict(values).get("reason", "")
    result["engines"] += [(marker, v) for key, v in values if key in ("engine", "requested_engine") and v != "unverified"]
    if not generator.marker_names_launch(message, attempt, launch.get("engine", ""), launch.get("map", "")):
        problem("markers_of_launch", f"{marker} does not name this launch (attempt {attempt}, engine "
                f"{launch.get('engine')}, map {launch.get('map')})")
        result["recovery"] = f"S{k}: {marker} belongs to another launch: {decision}"
        return result
    result["recoverable"] = identity and marker in ARCHIVES
    status_path = folder / "repo_status.json"
    if not status_path.is_file():
        reason = dict(values).get("reason", "?")
        problem("own_status", f"{marker} (reason={reason}) without repo_status.json")
        if marker == "_DONE":
            result["recovery"] = f"S{k}: _DONE without a status: {decision}"
        else:
            command = (recovery_command(recover[0], round_id, recover[1], k, recover[2], recover[3], launch)
                       if isinstance(recover, tuple) else f"the recovery command is withheld: {recover}")
            result["recovery"] = (f"S{k}: {marker} reason={reason} and no status: the shard never ran. Its _LAUNCH and "
                                  f"{marker} name this launch, so the launcher's recovery accepts it (it also requires "
                                  f"no live instance of attempt {attempt}, an AWS-side check). Recover it, then sync "
                                  f"into a fresh folder and run between again: {command}")
        return result
    try:
        status = generator.json_object(status_path.read_bytes(), Path("repo_status.json"))
    except (OSError, ValueError) as exc:
        problem("own_status", str(exc))
        result["recovery"] = f"S{k}: an unreadable repo_status.json: {decision}"
        return result
    result["engines"].append(("repo_status.json", status.get("engine")))
    rows = status.get("repos") if isinstance(status.get("repos"), list) else []
    result["rows"] = rows
    mismatch = [key for key in ("round", "engine", "attempt", "shard") if status.get(key) != launch.get(key)]
    if (status.get("schema_version") != generator.REPO_STATUS_SCHEMA or mismatch
            or not all(isinstance(row, dict) for row in rows) or [r.get("url") for r in rows] != urls):
        problem("own_status", f"repo_status.json is not this shard's own ({mismatch or 'its repositories'})")
        result["recovery"] = f"S{k}: repo_status.json does not match _LAUNCH: {decision}"
    if marker == "_FAILED" and result["reason"] == "no_repositories_cloned" and not result["kinds"]:
        path = folder / f"attempt-{attempt}-failed" / "repo_shas.json"
        try:
            shas = generator.repository_shas(path.read_bytes(), path)
            if shas or not all(row.get("status") == "CLONE_FAILED" and row.get("scanned") is False for row in rows):
                raise ValueError(f"{path}: expected an empty SHA object and only CLONE_FAILED rows")
            result["no_clone_commits"] = True
        except (OSError, ValueError) as exc:
            result["pin_problems"].append(f"S{k} no_repositories_cloned: {exc}")
            result["recoverable"] = False
    return result


def check_pinned_commits(checks: Checks, shards: list[dict[str, Any]], value: str) -> None:
    """repo_pins_scanned (review 4, C): with pins, every commit a shard
    recorded is its pin, and every finished shard recorded every repository."""
    bad = [p for s in shards for p in s["pin_problems"]]
    empty = [s["shard"] for s in shards if s.get("no_clone_commits")]
    checks.add("repo_pins_scanned", not bad, "; ".join(bad[:6]) + (f" and {len(bad) - 6} more" if len(bad) > 6
                                                                    else "") if bad else
               ("no configured repository pins" if value == "none" else
                "every repo_shas.json commit is its repository's pin; _DONE recorded every repository and "
                "mixed attempts recorded exactly the cloned set") +
               (f"; no commit recorded (no repository cloned): {empty}" if empty else ""),
               "each shard's repo_shas.json, the pins copy")


def instance_receipts(state: dict[str, Any], step: str, round_id: str, plan_sha256: str) -> dict[str, Any]:
    """Only receipts for this step, round and plan can confirm its shards."""
    active = {index for index, entry in enumerate(state["launches_printed"])
              if (entry["step"], entry["round"], entry["plan_sha256"]) == (step, round_id, plan_sha256)
              and not entry.get("not_started") and not entry.get("replaced_without_log")}
    return {iid: receipt for iid, receipt in state.get("instance_receipts", {}).get(step, {}).items()
            if (receipt["step"], receipt["round"], receipt["plan_sha256"]) == (step, round_id, plan_sha256)
            and receipt["launch"] in active}


def check_instances_recorded(checks: Checks, state: dict[str, Any], step: str, round_id: str, plan_sha256: str,
                             shards: list[dict[str, Any]], options: list[list[str]],
                             recoveries: list[str]) -> list[dict[str, str]]:
    """Check the attempt in each shard's _LAUNCH, even after a recovery."""
    confirmed = {(row["shard"], row["attempt"])
                 for row in instance_receipts(state, step, round_id, plan_sha256).values()}
    reasons = dict(options)
    accepted = []
    count = 0
    missing = False
    for shard in shards:
        if shard["launch"] is None:
            continue
        name, attempt = shard["shard"], shard["launch"].get("attempt", "")
        if (name, attempt) in confirmed:
            count += 1
            continue
        if name in reasons and weight_generator().ATTEMPT_TIME.fullmatch(attempt):
            accepted.append({"shard": name, "attempt": attempt, "reason": reasons[name], "accepted_at": now()})
            continue
        missing = True
        decision = (f"{name} attempt {attempt or '<missing>'}: no receipt for step {step}. If the instance is still "
                    f"listed, save the answer and attributes again and run `instances --step {step}`")
        if any(line.startswith(f"{name}:") and " ; THEN bash " in line for line in recoveries):
            decision += "; otherwise use this shard's recovery line and confirm the new attempt"
        checks.add("instances_recorded", False, decision +
                   f'; otherwise use the owner\'s recorded decision by name: --accept-unconfirmed-shard {name} '
                   '"<monitor entry>"', "_LAUNCH, the state’s instance receipts")
    unused = sorted(reasons.keys() - {row["shard"] for row in accepted})
    if unused:
        checks.add("accept_unconfirmed_shards", False, f"no missing receipt for a shard being read: {unused}",
                   "--accept-unconfirmed-shard, _LAUNCH")
    if not missing:
        checks.add("instances_recorded", True, f"{count} shard attempts confirmed",
                   "_LAUNCH, the state’s instance receipts")
    return accepted


def recovery_gate(checks: Checks, names: tuple[str, ...]) -> str:
    """Why a recovery command must be withheld, or "" (review 2, C2: only on
    a verified state, checkout and list)."""
    failed = [name for name in names if not checks.passed(name)]
    return f"{', '.join(failed)} did not pass, and the launcher is never run from an unverified checkout" \
        if failed else ""


def stage1_terminal_values(message: str, *, diagnostic: bool = False) -> dict[str, str]:
    # BSD wc pads the decimal used by the ordinary publisher after reports=.
    message = re.sub(r"(?<!\S)reports=[ \t]+(?=[0-9]+\b)", "reports=", message)
    pairs = weight_generator()._key_values(message)
    if diagnostic:
        # The failure writer reports the wrapper's exit in the reason and
        # the final trap's exit in the terminal. Neither is the scan's exit.
        pairs = [(key, value) for key, value in pairs if key != "exit"]
    values = dict(pairs)
    if len(pairs) != len(values) or len(message.splitlines()) != 1:
        raise ValueError("ambiguous singleton terminal fields")
    return values


def stage1_publication(shard: dict, name: str, marker: dict, values: dict,
                       files: dict[str, str], timing_files: dict[str, str]) -> int:
    """Verify the current ordinary layout. Historical selection stays with the corpus reader."""
    generator = weight_generator()
    reader = generator.public_report_corpus
    folder, launch = shard["folder"], shard["launch"]
    round_id, sid, attempt, engine = (launch[k] for k in ("round", "shard", "attempt", "engine"))

    def local(key: str) -> Path:
        path = folder / key
        if not path.resolve().is_relative_to(folder.resolve()):
            raise ValueError(f"{key}: outside the synced shard")
        return path

    def read(key: str) -> bytes:
        data = local(key).read_bytes()
        if not data:
            raise ValueError(f"{key}: empty")
        files[key] = sha256(data)
        return data

    def hash_artifact(key: str) -> int:
        with local(key).open("rb") as stream:
            size = os.fstat(stream.fileno()).st_size
            if not size:
                raise ValueError(f"{key}: empty")
            files[key] = hashlib.file_digest(stream, "sha256").hexdigest()
        return size

    def document(key: str) -> dict:
        return generator.json_object(read(key), Path(key))

    public_name, dev_name, executive, scan_log = reader.scan_artifact_names(name)
    roster = (shard["url"] + "\n").encode()
    if read("repos.txt") != roster or sha256(roster) != launch["map"]:
        raise ValueError("the downloaded roster does not match the accepted singleton")
    if stage1_terminal_values(read("_LAUNCH").decode().strip()) != launch:
        raise ValueError("_LAUNCH changed since the identity check")

    raw_shas = read("repo_shas.json")
    shas = generator.repository_shas(raw_shas, Path("repo_shas.json"))
    pin_digest = launch.get("repo_pins_sha256", "")
    if (shas != shard["source_pins"] or set(shas) != {name} or not HEX64.fullmatch(pin_digest)
            or values.get("repo_shas_sha256") != sha256(raw_shas)):
        raise ValueError("singleton repository SHA map is not bound by _DONE and the accepted pins")
    source_pin = shas[name]
    artifact = {"round_id": round_id, "shard_id": sid, "attempt_id": attempt,
                "status": "canonical", "completion_status": "completed"}
    provenance = document("shard_provenance.json")
    identity = f"{round_id}/{sid}/{attempt}/source_manifest.json"
    manifest = document("source_manifest.json")
    expected_source = {"status": "present", "identity": identity, "sha256": files["source_manifest.json"]}
    expected_engine = {"requested_revision": engine, "revision": engine}
    if (provenance.get("schema_version") != "metricguard.shard_provenance.v1"
            or provenance.get("artifact") != {**artifact, "shard_map_sha256": launch["map"]}
            or provenance.get("engine") != expected_engine or provenance.get("source_manifest") != expected_source):
        raise ValueError("shard provenance does not bind the current engine, source manifest and attempt")
    options = provenance["scan_options"]
    if options.get("repo_pins_sha256") not in (None, pin_digest):
        raise ValueError("shard provenance names different repository pins")
    sidecars = provenance["sidecars"]
    build = read("ssa_build_provenance.json")
    reader.validate_finished_build_sidecar(build, engine)
    if (any(sidecars.get(key) is not True for key in ("repo_shas", "source_manifest", "ssa_build"))
            or sidecars.get("repo_shas_sha256") != files["repo_shas.json"]
            or sidecars.get("ssa_build_sha256") != files["ssa_build_provenance.json"]):
        raise ValueError("shard provenance sidecar receipts do not match the downloaded bytes")

    entries = manifest["entries"]
    if (manifest.get("schema_version") != "metricguard.source_manifest.v1"
            or manifest.get("manifest_id") != identity or set(entries) != {name}
            or entries[name].get("repository_commit") != source_pin):
        raise ValueError("source manifest does not bind the singleton's pinned repository")
    public, developer = document(public_name), document(dev_name)
    if (not reader.is_public_report(public) or not reader.is_developer_report(developer)
            or developer.get("report_kind") != reader.DEVELOPER_REPORT_KIND):
        raise ValueError("downloaded reports have the wrong audiences")
    scan = public["scan"]
    scan_id = scan.get("scan_id")
    if not isinstance(scan_id, str) or not scan_id or (scan_id, source_pin) != (
            developer.get("scan_id"), scan.get("repository_commit")):
        raise ValueError("public and developer reports do not bind the same pinned scan")
    for half in (public, developer):
        receipt = half["provenance"]
        reader.validate_canonical_provenance(receipt)
        source = receipt["source"]
        binding = source["manifest"]
        if (receipt["engine"]["revision"] != engine
                or receipt["rules"]["content_root"] != provenance["rules"]["content_root"]
                or any(receipt["artifact"].get(key) != value for key, value in artifact.items())
                or source["repository_commit"] != source_pin or binding.get("entry") != name
                or binding.get("identity") != identity or binding["sha256"] != files["source_manifest.json"]
                or source["repository_dirty"] is not entries[name].get("repository_dirty")
                or binding.get("line_ending_normalization") != entries[name].get("line_ending_normalization")):
            raise ValueError("report provenance does not bind the current attempt's source and engine")
    heartbeat = document("heartbeat.json")
    updated = heartbeat.get("updated_at")
    started = datetime.strptime(attempt.split("-", 1)[0], "%Y%m%dT%H%M%SZ").replace(tzinfo=UTC)
    if (heartbeat.get("schema_version") != "metricguard.shard_heartbeat.v1"
            or heartbeat.get("state") != "DONE" or heartbeat.get("phase") != "finalize"
            or heartbeat.get("attempt_identity") != marker["attempt_identity"]
            or any(heartbeat.get(key) != launch[key] for key in ("round", "shard", "attempt", "engine"))
            or type(updated) not in (int, float) or not started.timestamp() <= updated < float("inf")):
        raise ValueError("no current final heartbeat for the singleton attempt")
    stamps = [half.get("scan_timestamp") for half in (scan, developer)]
    if any(stamp is not None for stamp in stamps):
        dates = [datetime.fromisoformat(stamp) for stamp in stamps]
        if (any(date.tzinfo is None for date in dates) or dates[0] != dates[1]
                or not started.timestamp() <= dates[0].timestamp() <= updated):
            raise ValueError("the report timestamps do not match the same current scan")
    summary = public.get("summary", {})
    attribution = summary.get("coverage_gap_attribution")
    attributed = (values["public_degraded"] == "1" and values["coverage_gaps_unattributed"] == "0"
                  and re.fullmatch(r"[1-9][0-9]*", values["coverage_gaps_attributed"])
                  and summary.get("scan_health_status") == "degraded" and attribution == "all_attributed")
    if not attributed and (values["public_degraded"] != "0" or attribution is not None
                           or summary.get("scan_health_status", "healthy") != "healthy"):
        raise ValueError("public scan health contradicts the healthy terminal coverage")

    hash_artifact(executive)
    log_size = hash_artifact(scan_log)
    final_log = marker["final_log"]
    if (final_log.get("status") != "available" or final_log.get("shard_attempt") != attempt
            or final_log.get("canonical_log") != scan_log or final_log.get("sha256") != files[scan_log]
            or type(final_log.get("total_bytes")) is not int or final_log["total_bytes"] != log_size):
        raise ValueError("the downloaded scan log does not match the current terminal receipt")
    status = document("repo_status.json")
    if (status.get("repos") != shard["rows"] or status.get("not_scanned") != []
            or any(status.get(key) != launch[key] for key in ("round", "shard", "attempt", "engine"))):
        raise ValueError("the final status does not match the checked singleton scan")
    wrapper_key = f"shard-{sid}.log"
    wrapper = read(wrapper_key).decode(errors="replace")
    result, = (line for line in wrapper.splitlines() if line.startswith(f"SCAN_RESULT repo={name} "))
    timing = dict(generator._key_values(result))
    if (timing.get("scan_log_bytes", str(log_size)) != str(log_size)
            or timing.get("degraded", "0") not in (("0", "1") if attributed else ("0",))):
        raise ValueError("the saved wrapper timing contradicts the current scan log or coverage")
    for key in ("_LAUNCH", "_DONE", "repos.txt", "repo_status.json", "heartbeat.json", wrapper_key):
        if files[key] != timing_files.get(f"{folder.name}/{key}"):
            raise ValueError(f"{key}: changed since the timing read")

    proof = reader.done_on_disk(folder, round_name=round_id)
    if proof is None or proof.get("published") != {name} or proof.get("terminal_sha256") != files["_DONE"]:
        raise ValueError((proof or {}).get("error", "no verified current singleton publication"))
    publication = marker.get("publication")
    if not isinstance(publication, dict):
        raise ValueError("the terminal does not commit the completed timing inputs")
    # The reader reopens the stored set. Only admit bytes shared by its
    # terminal, the timing parser and the checks above.
    committed = {**publication["objects"], "shard_provenance.json": publication["shard_provenance_sha256"]}
    for key, digest in committed.items():
        if files.get(key) != digest:
            raise ValueError(f"{key}: evidence differs from the verified terminal commitment")
    # The developer report counts C# compilation summaries, including ad hoc units.
    engines = developer.get("ssa_engines")
    if engines is None:
        return 0
    if not isinstance(engines, dict):
        raise ValueError("invalid developer ssa_engines")
    if "csharp" not in engines:
        return 0
    projects = engines["csharp"]["projects_analyzed"]
    if type(projects) is not int or projects < 0:
        raise ValueError("invalid developer ssa_engines.csharp.projects_analyzed")
    return projects


def stage1_health_outcomes(state: dict, urls: list[str], shards: list[dict], partial: dict,
                           *, evidence: dict | None = None) -> dict[str, str]:
    """Confirm custody and health before the planner can promote an observed duration."""
    confirmed = {(r["shard"], r["attempt"]) for r in instance_receipts(
        state, "1", state["round1"], state["step1"]["plan_sha256"]).values()}
    collisions = collision_names(corpus_urls())
    outcomes = {helper_name(url, collisions): "unconfirmed" for url in urls}
    complete = {"reports": "1", "expected": "1", "ssa_receipts": "valid", "coverage_gaps_unattributed": "0",
                "ssa_health": "healthy"}
    generator = weight_generator()
    reader = generator.public_report_corpus
    if evidence is None:
        evidence = {}
    for shard in shards:
        launch = shard["launch"]
        name = helper_name(shard["url"], collisions)
        reading = partial["records"].get(name)
        item: dict[str, Any] = {"observed_timing": reading, "admitted_timing": None, "files": {}}
        evidence[name] = item
        if (launch is None or (shard["shard"], launch.get("attempt")) not in confirmed
                or shard["problems"] or shard["pin_problems"] or name not in shard["verified_sources"]
                or not reading or len(shard["rows"]) != 1 or len(shard["markers"]) != 1):
            item["reason"] = "no checked singleton attempt, source pin and repository status"
            continue
        row, = shard["rows"]
        terminal, = shard["markers"]
        outcomes[name] = "unresolved"
        if terminal == generator.MIXED_MARKER:
            if reading.get("outcome") == "held":
                outcomes[name] = "unhealthy"
            item["reason"] = "mixed terminal has no complete singleton publication"
            continue
        scanned = (row.get("name") == name and row.get("status") == "SCANNED" and row.get("scanned") is True
                   and type(row.get("exit_code")) is int and row["exit_code"] in generator.COMPLETED_EXITS)
        try:
            folder = shard["folder"]
            raw = (folder / terminal).read_bytes()
            message = reader.shard_marker_message(raw.decode()).strip()
            marker = generator.json_object(raw, folder / terminal)
            identity = marker["attempt_identity"]
            values = stage1_terminal_values(message, diagnostic=terminal != "_DONE")
            sequence_base = int(launch["sequence_base"])
            if (message != shard["message"] or identity["repo"] != name
                    or not sequence_base < identity["sequence"] < sequence_base + RECOVERY_SEQUENCE_STEP
                    or any(values.get(key) != launch[key] for key in ("attempt", "map"))
                    or values.get("requested_engine", launch["engine"]) != launch["engine"]
                    or values.get("engine") not in (None, "unverified", launch["engine"])
                    or not (values.get("engine") == launch["engine"] or
                            values.get("requested_engine") == launch["engine"])):
                raise ValueError("terminal identity differs from the checked singleton attempt")
            files = item["files"]
            files[terminal] = sha256(raw)
            if terminal == "_DONE":
                wanted = {**complete, "engine": launch["engine"]}
                completed = (scanned and reading["kind"] == "completed" and reading.get("status") == "SCANNED/OK"
                             and type(reading.get("seconds")) is int and reading["seconds"] >= 0)
                coverage = (values.get("coverage_complete"), values.get("public_degraded"))
                gaps = values.get("coverage_gaps_attributed", "")
                covered = ((coverage == ("1", "0") and gaps == "0")
                           or (coverage == ("0", "1") and re.fullmatch(r"[1-9][0-9]*", gaps)))
                if (not completed or row["exit_code"] == 4 or values.get("coverage") is not None
                        or not covered or not message.startswith(f"SHARD_{shard['shard']}_COMPLETE ")
                        or any(values.get(key) != value for key, value in wanted.items())):
                    raise ValueError("the terminal does not corroborate complete singleton coverage and timing")
                projects = stage1_publication(shard, name, marker, values, files, partial["files_read"]["files"])
                item["admitted_timing"] = reading
                item["csharp_projects_analyzed"] = projects
                outcomes[name] = "reserved" if projects else "healthy"
                item["reason"] = ("reserved: csharp_provisioning_shared" if projects else
                                  "verified singleton publication with attributed coverage gaps" if gaps != "0" else
                                  "verified singleton publication with complete coverage")
                continue
            if (terminal == "_FAILED" and scanned and values.get("engine") == launch["engine"]
                    and values.get("reason") == "scan_or_ssa_health_failed"
                    and values.get("ssa_health") == "unhealthy"):
                outcomes[name] = "unhealthy"
            if (terminal in ("_FAILED", "_SPOT_INTERRUPTED") and row.get("name") == name
                    and values.get("engine") == launch["engine"]
                    and row.get("status") in generator.GUARD_STOPS and row.get("scanned") is False
                    and row.get("exit_code") in generator.TIMEOUT_EXITS and row.get("elapsed_seconds") is not None):
                # Do not take a cached wrapper/heartbeat maximum from an interrupted download.
                archive = f"attempt-{launch['attempt']}-{ARCHIVES[terminal]}/repo_shas.json"
                shas = (folder / archive).read_bytes()
                if generator.repository_shas(shas, Path(archive)) != shard["source_pins"]:
                    raise ValueError("the diagnostic clone does not bind the current repository pin")
                files[archive] = sha256(shas)
                source = folder / "repo_status.json"
                raw_status = source.read_bytes()
                if (generator.json_object(raw_status, source).get("repos") != [row]
                        or sha256(raw_status) != partial["files_read"]["files"].get(
                            f"{folder.name}/{source.name}")):
                    raise ValueError("the diagnostic status changed since the timing read")
                files[source.name] = sha256(raw_status)
                seconds = generator._seconds(row["elapsed_seconds"], str(source))
                item["admitted_timing"] = {**reading, "kind": "lower_bound", "seconds": seconds,
                                           "reading": "guard_elapsed", "source": str(source) + "#repos[0]"}
            item["reason"] = "diagnostic terminal has no complete singleton publication"
        except (OSError, ValueError, KeyError, TypeError, AttributeError, RuntimeError) as exc:
            item["reason"] = str(exc)
    return outcomes


def checked_stage1_results(state: dict, urls: list[str], shards: list[dict], partial: dict) -> tuple[dict, dict, dict]:
    evidence: dict[str, Any] = {}
    health = stage1_health_outcomes(state, urls, shards, partial, evidence=evidence)
    records = {
        name: evidence.get(name, {}).get("admitted_timing") or {"kind": "unverified", "seconds": None}
        for name in partial["records"]
    }
    return health, {**partial, "records": records}, evidence


def stage1_publication_digest(evidence: dict) -> str:
    return sha256(json.dumps({name: item["files"] for name, item in evidence.items()},
                             sort_keys=True).encode())


def between(args: argparse.Namespace) -> tuple[Checks, dict[str, Any]]:
    checks = Checks()
    report: dict[str, Any] = {"commands": [], "accepted": [], "notes": []}
    out = args.out.absolute()
    if not check_out_location(checks, out):
        return checks, report
    out = out.resolve()
    check_modules(checks)
    state, problem = load_state(out)
    if state is not None:
        state["out"] = str(out)
    admitted, checker = follow_on_state(checks, state, problem, out, {
        "round1": args.round1, "commit": args.commit, "checker_code_sha256": GIVEN["checker_code_sha256"]}, ("step1",))
    if not admitted:
        return checks, report
    assert state is not None
    commit, round1 = state["commit"], state["round1"]
    check_no_launch(checks, state, ("2",), args.launch_not_started, "between",
                    f"{out / 'between'} (step 2's plan and launcher) and drop the state's step2 section")
    at = checker.get("commit", commit)
    check_head(checks, at, f"between runs at the commit both steps scan, not at R: git -C {shlex.quote(str(ROOT))} "
                           f"switch --detach {commit} first")
    check_clean(checks)
    pins = check_pins_copy(checks, state)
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
    # Review 3, L7: a shard excluded on the owner's decision is not read; the
    # generator reads the round without it, so its repository keeps its
    # earlier weight and flags.
    excluded = [{"shard": name.upper(), "url": urls[int(name[1:]) - 1] if name[1:].isdigit() and
                 0 < int(name[1:]) <= len(urls) else None, "reason": reason} for name, reason in args.exclude_shard]
    bad = [e["shard"] for e in excluded if e["url"] is None]
    checks.add("excluded_shards", not bad, f"not a step-1 shard: {bad}" if bad else (
        "none" if not excluded else "excluded on the owner's decision: " + "; ".join(
            f"{e['shard']} ({e['url']}): {e['reason']}" for e in excluded)), "--exclude-shard, the step-1 list")
    skip = {e["shard"] for e in excluded}
    for e in excluded:
        e["repo"] = (e["url"] or "?").rsplit("/", 1)[-1].removesuffix(".git")
    fleet_audit = state.get("fleet_audit")
    assignment = state["step1"].get("assignment", {})
    if fleet_audit:
        why = assignment_problem(assignment)
        try:
            if file_sha(folder / "_repo_pins.txt") != pins[0]:
                why = "synced Stage 1 source pins differ from the accepted assignment"
        except OSError as exc:
            why = str(exc)
        checks.add("fleet_assignment_unchanged", bool(assignment) and not why,
                   why or "the accepted Stage 1 assignment", "state and assignment file")
    gate = recovery_gate(checks, ("state", "checkout_commit", "checkout_clean", "step1_list_unchanged", "round_folder",
                                  "repo_pins_unchanged", *(("fleet_assignment_unchanged",) if fleet_audit else ())))
    recover: tuple[dict[str, str], Path, str, str] | str = gate or (
        step1_launch_values(state), out, "1", state.get("launch_code_sha256", ""))
    shards = [read_shard(folder / f"shard-S{k}", k, [url], round1, commit, state["subnet_spread"], recover, pins,
                         **({"assignment_sha": assignment["file_sha256"]} if assignment else {}))
              for k, url in enumerate(urls, 1) if f"S{k}" not in skip]
    details = {
        "shard_folders": f"{len(urls)} shard folders, each with its _LAUNCH" + (
            f"; unexpected folders {extra}" if extra else ""),
        "one_marker_each": "exactly one terminal marker in every shard",
        "launch_records": f"every _LAUNCH names {round1}, its shard, expected=1, engine {commit}, the map of its URL, "
                          f"subnet_spread={state['subnet_spread']}, repo_pins_sha256={pins[0]} and the pinned launch "
                          "values (market=spot, no threshold, the default memo)",
        "markers_of_launch": "every marker names its launch's attempt, engine and map (the recovery's rule)",
        "own_status": "every shard holds its own repo_status.json (round, engine, attempt, shard, URL)",
    }
    for check, detail in details.items():
        bad = [s for s in shards if check in s["kinds"]]
        checks.add(check, not bad and not (check == "shard_folders" and extra),
                   "; ".join(f"{s['shard']}: {', '.join(s['problems'])}" for s in bad) or detail,
                   "the step-1 round folder")
    check_pinned_commits(checks, shards, pins[0])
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
    unconfirmed = check_instances_recorded(checks, state, "1", round1, state["step1"]["plan_sha256"],
                                           shards, args.accept_unconfirmed_shard, report["recovery"])
    if report["recovery"]:
        report["notes"].append(LAUNCHER_HINT_NOTE)
    report["shards"] = [{k: s.get(k) for k in ("shard", "url", "markers", "problems", "mixed_counts")} for s in shards]
    if not checks.ok:
        checks.skip("regenerate", "not run: the step-1 folder or the checkout failed a check above")
        return checks, report
    regen, final = pending(out, "between"), out / "between"
    stage1_evidence_sha256 = None
    if fleet_audit:
        if args.acknowledge_excess:
            checks.add("fleet_timing", False, "--acknowledge-excess applies to the historical attempt only")
            return checks, report
        try:
            partial = weight_generator().partial_round_results(
                step1_view(folder, excluded, regen / "view"), LAUNCHER.read_text(), commit)
            health, planned, evidence = checked_stage1_results(state, urls, shards, partial)
            report.update(observed_stage1_timings=partial["kinds"], stage1_evidence=evidence, stage1_health=health)
            stage1_evidence_sha256 = stage1_publication_digest(evidence)
        except (OSError, ValueError, KeyError) as exc:
            checks.add("regenerate", False, str(exc), str(folder))
            return checks, report
        checks.add("regenerate", True, f"{len(partial['records'])} checked Stage 1 records at {commit}", str(folder))
        plan = checked_fleet_plan(checks, regen, Path(fleet_audit["copy"]), fleet_audit["file_sha256"], pins[1],
                                  planned, stage1_health=health)
        if plan is None:
            return checks, report
        manifest = plan
        timing_digest = partial["files_read"]["sha256"]
        acceptances = check_over_limit(checks, over_limit_rows(plan["repos"]), dict(args.accept_over_limit),
                                       state.get("between", {}).get("accepted_over_limit"),
                                       PLAN_LIMIT_SECONDS, "the step-2 plan")
        (regen / "launcher.sh").write_bytes(LAUNCHER.read_bytes())
        report.update({"step2_limits": plan["step2"]["limits"], "step2_cost_usd": plan["step2"]["cost_usd"],
                       "stage1_timings": dict(sorted(Counter(row["kind"] for name, row in planned["records"].items()
                                                             if health[name] != "unconfirmed").items())),
                       "eligible_stage1_records": plan["step1_measurements"],
                       "fleet_audit": fleet_audit})
        if "stage2_reservations" in plan:
            report["stage2_reservations"] = plan["stage2_reservations"]
    else:
        extra_args = ["--partial-round", str(step1_view(folder, excluded, regen / "view")), "--partial-round-engine",
                      commit]
        for repo, reason in args.acknowledge_excess:
            extra_args += ["--acknowledge-excess", repo, reason]
        done = run_generator(regen, out, state["inputs"], extra_args)
        why = generator_problem(done, regen)
        if not checks.add("regenerate", not why, why or f"the generator read {folder} (its files: {final} once every "
                          f"check passes; {regen} while one fails)", "the checkout's generator, the inputs, the step-1 folder"):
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
        acceptances = check_over_limit(checks, over_limit_rows(manifest["repos"]), dict(args.accept_over_limit),
                                       state.get("between", {}).get("accepted_over_limit"),
                                       PLAN_LIMIT_SECONDS, "the step-2 plan")
        before = json.loads(Path(state["step1"]["manifest"]).read_text())
        report.update(l3_items(before, manifest, plan, dict(args.accept_over_limit)))
        report["summary"] = [line for line in done.stdout.splitlines() if line.startswith("# ")]
        timing_digest = manifest["inputs"]["files_read"]["partial_rounds"][0]["sha256"]
    if not checks.ok:
        return checks, report
    record_number = 0
    if not fleet_audit:
        branches = git("for-each-ref", "--format=%(refname:strip=2)", "refs/heads")
        if branches.returncode != 0:
            checks.add("record_branch", False, f"could not list local branches: {branches.stderr.strip()}",
                       "git for-each-ref refs/heads")
            return checks, report
        occupied = {branch.split("/", 1)[0].casefold() for branch in branches.stdout.splitlines()}
        branch_base = f"round1058-table-{commit[:9]}"
        record_number = state.get("between", {}).get("record_number", 0) + 1
        branch = branch_base if record_number == 1 else f"{branch_base}-{record_number}"
        while branch.casefold() in occupied:
            record_number += 1
            branch = f"{branch_base}-{record_number}"
    promote(out, "between")  # the run passed: its scratch folder becomes <out>/between
    quoted_root = shlex.quote(str(ROOT))
    report["accepted"] = acceptances
    report["accepted_unconfirmed_shards"] = unconfirmed
    report["commands"] = [] if fleet_audit else [
        f"cd {quoted_root} && git switch -c {branch} && "
        f"cp -- {shlex.quote(str(final / 'launcher.sh'))} {LAUNCHER_PATH} && git commit -am "
        f"{shlex.quote(f'Round 1058 step-2 table from {round1}')}   # NOT RUN: the coordinator's record commit R",
        checker_command("step2", out, "--launch-code-sha256", state["launch_code_sha256"], note="then step 2's "
                        "checks, from R, with this interpreter; the digests are step 1's; add --round2 <id>. "
                        f"Choose it before R exists if desired: it must hold {commit[:9]}, the first nine characters "
                        f"of the commit both steps scan, and differ from step 1's {round1}. "
                        "round_id_budget estimates the limit and the launcher's render checks the actual size.")]
    if fleet_audit:
        report["commands"] = [checker_command(
            "step2", out, "--launch-code-sha256", state["launch_code_sha256"],
            note=f"run at {at} with --round2 <id> containing {commit[:9]}; Stage 2 uses the checked assignment")]
    report["excluded"] = [f"{e['shard']} {e['repo']}: {e['reason']}" for e in excluded]
    state["between"] = {
        "checked_at": now(), "round1_folder": str(folder), "record_number": record_number,
        "accepted_over_limit": acceptances,
        "accepted_unconfirmed_shards": unconfirmed,
        "acknowledge_excess": [{"repo": r, "reason": why} for r, why in args.acknowledge_excess],
        "launcher": str(final / "launcher.sh"), "launcher_sha256": file_sha(final / "launcher.sh"),
        "table_sha256": manifest["weights_sha256"], "manifest": str(final / "weights.json"),
        "manifest_sha256": file_sha(final / "weights.json"), "plan": str(final / "plan.json"),
        "plan_sha256": file_sha(final / "plan.json"), "limits": plan["step2"]["limits"],
        "step1_folder_files_sha256": timing_digest,
        **({"stage1_evidence_sha256": stage1_evidence_sha256} if stage1_evidence_sha256 is not None else {}),
        "excluded": [{**e, "at": now()} for e in excluded]}
    if excluded:
        state.setdefault("history", []).append({"at": now(), "event": "between excluded " + "; ".join(
            f"{e['shard']} {e['repo']} on the owner's decision: {e['reason']}" for e in excluded)})
    mark_not_started(out, state, ("2",), args.launch_not_started, "between")
    if "step2" in state:
        state.setdefault("history", []).append({"at": now(), "event": "between rerun dropped step2"})
        state.pop("step2")
        report["notes"].append("this between run dropped the state's step2 section: run step2 again")
    save_state(out, state)
    return checks, report


def l3_items(before: dict[str, Any], after: dict[str, Any], plan: dict[str, Any], accepted: dict[str, str]) -> dict[str, Any]:
    """Review condition L3, from the manifests (never from summary text)."""
    ratios_now = after["class_ratios_near_final_over_round1057"]
    estimates_then = {e["repo"]: e for e in before["estimates"]}

    def effective(manifest: dict[str, Any], cls: str) -> tuple[float, str]:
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

def check_stage2_reservations(checks: Checks, state: dict, plan: dict, partial: dict, folder: Path,
                              pins: tuple[str, dict[str, str]]) -> None:
    """Re-derive the sealed reservations before writing a launch assignment."""
    record = state["fleet_audit"]
    audit_path = Path(record["copy"])
    try:
        _, audit = read_fleet_audit(audit_path, record["file_sha256"])
        if audit != plan["audit"]:
            raise ValueError("plan's canonical audit differs from the reviewed fleet audit")
        assignment = state["step1"]["assignment"]
        if why := assignment_problem(assignment):
            raise ValueError(why)
        if file_sha(folder / "_repo_pins.txt") != pins[0]:
            raise ValueError("synced Stage 1 source pins differ from the accepted assignment")
        urls = [row["url"] for row in plan["step1"]["repos"]]
        skipped = {e["shard"] for e in state["between"]["excluded"]}
        shards = [read_shard(folder / f"shard-S{k}", k, [url], state["round1"], state["commit"],
                             state["subnet_spread"], "", pins, assignment_sha=assignment["file_sha256"])
                  for k, url in enumerate(urls, 1) if f"S{k}" not in skipped]
        for shard in shards:
            if problems := shard["problems"] + shard["pin_problems"]:
                raise ValueError(f"{shard['shard']}: {'; '.join(problems)}")
        health, planned, evidence = checked_stage1_results(state, urls, shards, partial)
        if stage1_publication_digest(evidence) != state["between"].get("stage1_evidence_sha256"):
            raise ValueError("Stage 1 publication evidence changed or was not sealed by between; run between again")
        expected = weight_generator().scoped_fleet_plan(LAUNCHER.read_text(), json.loads(POLICY.read_text()),
                                                       audit, planned, stage1_health=health)
        if any(plan.get(key) != expected.get(key) for key in ("stage1_health", "stage2_reservations", "weights", "members")):
            raise ValueError("Stage 1 health or the derived assignments changed since between; run between again")
    except (OSError, ValueError, KeyError, TypeError) as exc:
        checks.add("stage2_reservations", False, str(exc), str(audit_path))
        return
    reserved = expected.get("stage2_reservations", audit["singletons"])
    checks.add("stage2_reservations", True, f"{len(reserved)} reservations rederived from the "
               "reviewed audit and confirmed Stage 1 outcomes", str(audit_path))


def table_lines(text: str) -> range:
    """1-based line numbers strictly inside the REPO_WEIGHTS_SEC=( ... ) block."""
    lines = text.split("\n")
    start = lines.index("REPO_WEIGHTS_SEC=(") + 1
    end = next(i for i in range(start, len(lines)) if lines[i] == ")")
    return range(start + 1, end + 1)


def diff_classes(diff: str, old_text: str, new_text: str) -> tuple[list[str], dict[str, int]]:
    """Changed lines of a -U0 unified diff of the launcher: numeric rows and
    comment lines inside the generated weight table are allowed; every other
    changed line (its header comments included, which the digest now hashes:
    review 4, B5) is returned with why."""
    sides = {"-": table_lines(old_text), "+": table_lines(new_text)}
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
        why = ""
        if number in sides[side]:
            if NUMERIC_ROW.fullmatch(body):
                counts["table_row"] += 1
            elif COMMENT_LINE.fullmatch(body):
                counts["comment"] += 1
            else:
                why = "not a numeric row or comment inside the table"
        else:
            why = "outside the generated table"
        if why:
            other.append(f"{line[:100]!r} at {'old' if side == '-' else 'new'} line {number}: {why}")
        if side == "+":
            new_line += 1
        else:
            old_line += 1
    return other, counts


def step2(args: argparse.Namespace) -> tuple[Checks, dict[str, Any]]:
    checks = Checks()
    report: dict[str, Any] = {"commands": [], "accepted": [], "notes": []}
    out = args.out.absolute()
    if not check_out_location(checks, out):
        return checks, report
    out = out.resolve()
    check_modules(checks)
    state, problem = load_state(out)
    if state is not None:
        state["out"] = str(out)
    admitted, checker = follow_on_state(checks, state, problem, out, {
        "round1": args.round1, "commit": args.commit, "checker_code_sha256": GIVEN["checker_code_sha256"]},
        ("step1", "between"))
    if not admitted:
        return checks, report
    assert state is not None
    commit = state["commit"]
    prior = state.get("step2", {}).get("round2")
    # Review 4, H3: a step2 rerun after step 2's launch was printed would
    # replace the values that launch and its recoveries read.
    check_no_launch(checks, state, ("2",), args.launch_not_started, "step2", "the state's step2 values")
    check_round_id(checks, "round_id", args.round2)
    round_key = args.round2.casefold()
    earlier = [state["round1"], *(entry["round"] for entry in state.get("launches_printed", [])
                                  if entry["round"] != args.round2)]
    alias = next((name for name in earlier if name.casefold() == round_key), None)
    checks.add("round2_fresh", alias is None and prior in (None, args.round2),
               (f"{args.round2} would use {alias}'s launch paths on a case-insensitive filesystem" if alias else
                f"{args.round2} differs from step 1's {state['round1']}") +
               (f"; the state names {prior}" if prior and prior != args.round2 else ""),
               "the argument, the state file")
    check_round_binds(checks, args.round2, commit, "the commit both steps scan")
    check_clean(checks)
    pins = check_pins_copy(checks, state)
    check_on_origin(checks, commit)
    launch_code = check_launch_code(checks, args.launch_code_sha256, state.get("launch_code_sha256"))
    check_owner_values(checks, json.loads(POLICY.read_text()))
    head = git("rev-parse", "HEAD").stdout.strip()
    if checker:
        checks.add("based_on_commit", True, f"HEAD {checker['commit']} contains {commit}", "checker_descendant")
        checks.add("diff_classes", True, f"checker and test paths only: {checker['paths']}", "checker_descendant")
    else:
        based = git("merge-base", "--is-ancestor", commit, "HEAD").returncode == 0
        checks.add("based_on_commit", based, f"HEAD {head} {'contains' if based else 'does NOT contain'} {commit}",
                   "git merge-base --is-ancestor <commit> HEAD")
        # --no-ext-diff --no-textconv: no external diff or text conversion (a
        # configured diff.external could print nothing for a changed file).
        names = git("diff", "--no-ext-diff", "--no-textconv", "--name-only", commit, "HEAD").stdout.split()
        diff = git("diff", "--no-ext-diff", "--no-textconv", "--no-color", "-U0", commit, "HEAD", "--",
                   LAUNCHER_PATH).stdout
        try:
            other, counts = diff_classes(diff, git("show", f"{commit}:{LAUNCHER_PATH}").stdout,
                                         git("show", f"HEAD:{LAUNCHER_PATH}").stdout)
        except (ValueError, StopIteration):
            other, counts = ["the weight table was not found in one of the two launchers"], {"comment": 0, "table_row": 0}
        checks.add("diff_classes", names in ([], [LAUNCHER_PATH]) and not other,
                   (f"paths {names}; " if names not in ([], [LAUNCHER_PATH]) else "") +
                   (f"{len(other)} other lines, first: {other[0]}" if other else
                    f"{counts['comment']} comment lines and {counts['table_row']} table rows inside the generated table of "
                    f"{LAUNCHER_PATH} only"), f"git diff {commit[:9]} HEAD")
    fleet_audit = state.get("fleet_audit")
    if fleet_audit:
        at = checker.get("commit", commit)
        checks.add("fleet_checkout", head == at, f"Stage 2 assignment runs from the checked checkout {at}"
                   if checker else f"Stage 2 assignment runs from the Stage 1 checkout {commit}", "git rev-parse HEAD")
    between_state = state["between"]
    regenerated = file_sha(LAUNCHER) == between_state["launcher_sha256"]
    checks.add("table_is_regenerated", regenerated,
               f"{LAUNCHER_PATH} {'equals' if regenerated else 'DIFFERS FROM'} the launcher regenerated between the "
               f"steps (table SHA-256 {between_state['table_sha256']})", f"{LAUNCHER_PATH}, the state")
    check_launcher(checks, LAUNCHER.read_text())
    plan_path, manifest_path = Path(between_state["plan"]), Path(between_state["manifest"])
    plan_ok = all(path.is_file() and file_sha(path) == between_state[key] for path, key in (
        (plan_path, "plan_sha256"), (manifest_path, "manifest_sha256")))
    if not checks.add("plan_unchanged", plan_ok, f"{plan_path} and {manifest_path.name} hash as recorded between "
                      "the steps" if plan_ok else f"{plan_path} or {manifest_path} differs from what between recorded",
                      str(plan_path)):
        return checks, report
    plan = json.loads(plan_path.read_text())
    manifest = json.loads(manifest_path.read_text())
    # The step-1 folder as between read it: re-read by the generator's own
    # reader (one marker each, every launch record, the engine), its files'
    # digest against the one between recorded. This replaces cycle 1's
    # engine_same_as_step1, which could not fail once between had passed.
    folder = Path(between_state["round1_folder"])
    try:
        partial = weight_generator().partial_round_results(step1_view(folder, between_state.get("excluded", []), out / "step2.view"),
                                            LAUNCHER.read_text(), commit)
        same_folder = partial["files_read"]["sha256"] == between_state["step1_folder_files_sha256"]
        detail = (f"{folder}: every file between read hashes as then; the launch records name {commit}"
                  if same_folder else f"{folder} changed since between: its files' digest "
                  f"{partial['files_read']['sha256'][:16]}..., recorded {between_state['step1_folder_files_sha256'][:16]}...")
    except (OSError, ValueError, KeyError) as exc:
        same_folder, detail = False, f"{folder} no longer reads as a finished step-1 round: {exc}"
    checks.add("step1_folder_unchanged", same_folder, detail, "the step-1 folder, the state")
    if fleet_audit and same_folder and checks.passed("repo_pins_unchanged"):
        check_stage2_reservations(checks, state, plan, partial, folder, pins)
    # The manifest's rows (weight and uncapped seconds), the plan's flags as a
    # cross-check: both written by between's one generator run.
    over = over_limit_rows(manifest["repos"])
    flagged = {r["name"] for s in plan["step2"]["shards"] for r in s["repos"] if "planned_over_limit" in r["flags"]}
    accepted = {a["repo"]: a for a in between_state["accepted_over_limit"]}
    missing = [f"{name} ({row['uncapped_seconds']} s, weight {row['weight_seconds']} s)" for name, row in over.items()
               if name not in accepted or (accepted[name]["weight_seconds"], accepted[name]["uncapped_seconds"])
               != (row["weight_seconds"], row["uncapped_seconds"])]
    stray = sorted(set(accepted) - set(over))
    unflagged = sorted(set(over) ^ flagged)
    checks.add("over_limit_accepted", not missing and not stray and not unflagged,
               (f"planned over {PLAN_LIMIT_SECONDS} s and not accepted between the steps (or for other "
                f"seconds): {missing}" if missing else "") + (f"; accepted but not in the plan: {stray}" if stray else "")
               + (f"; the plan's and the manifest's flags differ: {unflagged}" if unflagged else "")
               or f"{len(over)} planned over {PLAN_LIMIT_SECONDS} s, each accepted between the steps for "
               "the same seconds", "the manifest's planned_over_limit rows, the plan's flags, the state's acceptances")
    limits = plan["step2"]["limits"]
    copy = state_pins(state).get("copy")
    values = {"MG_SCAN_BRANCH": commit, "MG_SCAN_TIMEOUT": str(limits["MG_SCAN_TIMEOUT"]),
              "MG_INSTANCE_MAX_MINUTES": str(limits["MG_INSTANCE_MAX_MINUTES"]),
              "MG_SCAN_SUBNET_SPREAD": state["subnet_spread"], **({"MG_REPO_PINS_FILE": copy} if copy else {})}
    check_pins_cover(checks, pins[1], pins[0], [r["url"] for s in plan["step2"]["shards"] for r in s["repos"]],
                     "the step-2 plan")
    work = out / "step2"
    work.mkdir(parents=True, exist_ok=True)
    # M1: the launcher is started only when the checkout is R and clean, its
    # only change is the table, and the table is the one regenerated.
    if not checks.passed("round_id", "checkout_clean", "diff_classes", "table_is_regenerated", "launch_code",
                         "repo_pins_unchanged"):
        checks.skip("preview", "not started: the checkout, its diff, its table, the pins copy or the round id failed "
                    "a check above, and the launcher is never run on an unverified checkout")
        return checks, report
    assignment = {}
    if fleet_audit:
        if not checks.ok:
            return checks, report
        assignment = seal_assignment(checks, work / f"{args.round2}.fleet-assignment.json", plan, "2", commit,
                                     args.round2)
        if not assignment:
            return checks, report
        values.update(assignment_values(assignment))
        report["fleet_assignment"] = assignment
    shown = run_preview(checks, work, out, args.round2, values)
    report["preview_plan"] = str(work / "preview.json")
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
    check_preview_values(checks, shown, args.round2, commit, STEP2_SHARDS)
    timeout, minutes = check_limits(checks, limits, [[r[2] or 0 for r in s[1]] for s in shown_plan])
    check_round_budget(checks, work, out, args.round2, values, len(planned), pins[0])
    report.update({"record_commit": head, "table_sha256": between_state["table_sha256"], "limits": limits,
                   "cost_usd": plan["step2"]["cost_usd"]})
    if not checks.ok:
        return checks, report
    launch = {**values, "MG_SCAN_TIMEOUT": timeout, "MG_INSTANCE_MAX_MINUTES": minutes}
    mark_not_started(out, state, ("2",), args.launch_not_started, "step2")
    report["accepted"] = between_state["accepted_over_limit"]
    report["commands"] = render_block(launch, args.round2, out, "2", launch_code)
    report["notes"] = [NO_MARKER_NOTE, *(
        f"excluded between the steps on the owner's decision: {e['shard']} {e['repo']} ({e['reason']}); it keeps its "
        "earlier weight and flags" for e in between_state.get("excluded", [])),
        LAUNCHER_HINT_NOTE + "; for a step-2 shard: sync step 2's round, then "
        f"{shlex.quote(sys.executable)} {shlex.quote(str(CHECKER))} after --step 2 --out "
        f"{shlex.quote(str(out))} --checker-code-sha256 {GIVEN['checker_code_sha256']} --round-folder <the synced "
        "step-2 round> prints its render line"]
    state["step2"] = {**({"assignment": assignment} if assignment else {}),
                      "checked_at": now(), "round2": args.round2, "record_commit": head,
                      "launcher_sha256": file_sha(LAUNCHER), "values": launch,
                      "limits": {"MG_SCAN_TIMEOUT": timeout, "MG_INSTANCE_MAX_MINUTES": minutes}}
    save_state(out, state)
    return checks, report


# ── after a step ─────────────────────────────────────────────────────────────

def after(args: argparse.Namespace) -> tuple[Checks, dict[str, Any]]:
    """A synced round of either step, read against the state: the folder must
    be that step's round (its _LAUNCH records name the step's round id from
    the state); report each shard; fail on a launch record other than the
    step's (identity, the subnet spread, the pinned values), on anything but
    spot, and on another commit; print the only recovery line for each
    recoverable shard, on a verified checkout only (review 2, L3, L4, C2)."""
    checks = Checks()
    report: dict[str, Any] = {"commands": [], "accepted": [], "notes": []}
    out = args.out.absolute()
    if not check_out_location(checks, out):
        return checks, report
    out = out.resolve()
    check_modules(checks)
    state, problem = load_state(out)
    if state is not None:
        state["out"] = str(out)
    need = ("step1",) if args.step == "1" else ("step1", "between", "step2")
    admitted, checker = follow_on_state(checks, state, problem, out,
                                        {"checker_code_sha256": GIVEN["checker_code_sha256"]}, need)
    if not admitted:
        return checks, report
    assert state is not None
    commit = state["commit"]
    if args.step == "1":  # the step's round id, the commit its checkout must be at, what lists its shards
        round_id, at = state["round1"], checker.get("commit", commit)
        source, recorded = Path(state["step1"]["list"]), state["step1"]["list_sha256"]
    else:
        round_id, at = state["step2"]["round2"], state["step2"]["record_commit"]
        source, recorded = Path(state["between"]["plan"]), state["between"]["plan_sha256"]
    check_head(checks, at, f"after --step {args.step} reads and recovers from the checkout step {args.step} launched "
                           f"from: git -C {shlex.quote(str(ROOT))} switch --detach {at}")
    check_clean(checks)
    pins = check_pins_copy(checks, state)
    data = source.read_bytes() if source.is_file() else b""
    if not checks.add("step_list_unchanged", sha256(data) == recorded,
                      f"{source}: SHA-256 {sha256(data)[:16]}..., recorded {recorded[:16]}...", str(source)):
        return checks, report
    if args.step == "1":
        expected = [(k, [u]) for k, u in enumerate(data.decode().split("\n")[:-1], 1)]
        values = step1_launch_values(state)
    else:
        expected = [(int(s["shard"]), [r["url"] for r in s["repos"]])
                    for s in json.loads(data)["step2"]["shards"] if s["repos"]]
        values = step2_launch_values(state)
    folder = (args.round_folder or ROOT / "Reports/scans" / round_id).resolve()
    present = sorted(p.name for p in folder.glob("shard-S*") if p.is_dir()) if folder.is_dir() else []
    rounds = sorted({str(dict(weight_generator()._key_values(read_bytes_text(folder / name / "_LAUNCH"))).get("round"))
                     for name in present if (folder / name / "_LAUNCH").is_file()})
    if not checks.add("round_folder", bool(present) and rounds == [round_id],
                      f"{folder}: {len(present)} shard folders, every _LAUNCH names {round_id} (step {args.step}'s "
                      "round in the state)" if present and rounds == [round_id] else
                      f"{folder}: " + ("missing" if not folder.is_dir() else "no shard folder" if not present else
                                       f"_LAUNCH rounds {rounds}, not only {round_id} (step {args.step}'s round in "
                                       "the state): another step's or round's folder"), str(folder)):
        return checks, report
    assignment = state[f"step{args.step}"].get("assignment", {})
    if assignment:
        why = assignment_problem(assignment)
        unknown_shards = set(present) - {f"shard-S{k}" for k, _ in expected}
        if unknown_shards:
            why = f"shards outside the accepted assignment: {sorted(unknown_shards)}"
        if args.step == "1":
            corpus_data = data
        else:
            scope = json.loads(data)["audit"]["repos"]
            corpus_data = "".join(f"{url}\n" for url in corpus_urls() if url in scope).encode()
        try:
            if (folder / "_corpus.txt").read_bytes() != corpus_data or file_sha(folder / "_repo_pins.txt") != pins[0]:
                why = "synced scope or source pins differ from the accepted assignment"
        except OSError as exc:
            why = str(exc)
        checks.add("fleet_assignment_unchanged", not why, why or "the accepted assignment, scope and pins",
                   "state, assignment file and synced round")
    gate = recovery_gate(checks, ("state", "checkout_commit", "checkout_clean", "step_list_unchanged",
                                  "round_folder", "repo_pins_unchanged",
                                  *(("fleet_assignment_unchanged",) if assignment else ())))
    kinds, not_spot, other_values, engines, not_completed, missing, recovery = [], [], [], set(), [], [], []
    unended: list[str] = []
    done_count = 0
    shards = []
    for k, urls in expected:
        shard = read_shard(folder / f"shard-S{k}", k, urls, round_id, commit, state["subnet_spread"],
                           gate or (values, out, args.step, state.get("launch_code_sha256", "")), pins,
                           **({"assignment_sha": assignment["file_sha256"]} if assignment else {}))
        shards.append(shard)
        names = [u.rsplit("/", 1)[-1].removesuffix(".git") for u in urls]
        if shard["launch"] is None:
            missing.append(f"S{k}")
            kinds.append(f"S{k}: " + ", ".join(shard["problems"]))
            not_completed += [f"{n} (S{k}: not launched)" for n in names]
            continue
        wrong = shard["wrong"]
        if "market" in wrong:
            not_spot.append(f"S{k} market={wrong['market'][0]}")
        other_values += [f"S{k} {key}={got!r} (expected {value!r})" for key, (got, value) in wrong.items()
                         if key not in ("market", "engine")]
        engines.update(shard["engines"])
        markers = shard["markers"]
        done_count += markers == ["_DONE"]
        mixed = weight_generator().MIXED_MARKER in markers
        if not markers or (mixed and "mixed_counts" not in shard):
            unended.append(f"S{k}")
        if mixed and shard["recovery"]:
            recovery.append(shard["recovery"])
        kinds.append(f"S{k}: " + ("+".join(markers) if markers else "no marker") +
                     (f" reason={shard['reason']}" if shard.get("reason") else "") +
                     "".join(f"; {p}" for p, kind in zip(shard["problems"], shard["kinds"], strict=True)
                             if kind != "launch_records"))
        if shard["rows"]:
            not_completed += [f"{row.get('name')} (S{k}: {row.get('status')})" for row in shard["rows"]
                              if row.get("status") != "SCANNED"]
        elif markers != ["_DONE"]:
            not_completed += [f"{n} (S{k}: no status)" for n in names]
        timed_out = [row.get("name") for row in shard["rows"] if row.get("status") == "TIMED_OUT"]
        if shard["recoverable"]:
            recovery.append(f"S{k}: {markers[0]}" + (f" reason={shard['reason']}" if shard.get("reason") else "") +
                            ": " + (
                                f"{', '.join(timed_out)} ran to the scan timeout ({SCAN_TIMEOUT_SECONDS} s): a recovery "
                                "would rerun it to the same timeout, so none is offered; a decision for the owner"
                                if timed_out else recovery_command(values, round_id, out, k, args.step,
                                                                   state.get("launch_code_sha256", ""), shard["launch"])
                                if not gate else f"the recovery command is withheld: {gate}"))
    checks.add("launch_records", not other_values,
               f"other launch values: {other_values[:8]}" if other_values else
               f"every _LAUNCH names its shard, its repositories' map, subnet_spread={state['subnet_spread']}, "
               f"repo_pins_sha256={pins[0]} and the pinned launch values (no threshold, the default memo)",
               "each shard's _LAUNCH")
    checks.add("all_spot", not not_spot, "every launch record says market=spot" if not not_spot else
               f"not spot: {not_spot}", "each shard's _LAUNCH")
    checks.add("shards_ended", not unended and not missing,
               f"no terminal marker: {unended}; not launched: {missing} (still running, never booted, or not synced: "
               "a decision for the owner, or sync again)" if unended or missing else
               f"every one of the {len(expected)} shards ended with a terminal marker",
               "each shard's markers")
    check_pinned_commits(checks, shards, pins[0])
    other = sorted((where, value) for where, value in engines if value != commit)
    checks.add("scanned_commit", not other, f"every launch record, status and marker engine is {commit}" if not other
               else f"other engines: {other[:6]}", "_LAUNCH, repo_status.json, the markers")
    report.update({"round": round_id, "folder": str(folder), "shards": len(expected), "done": done_count,
                   "done_of_shards": f"{done_count} _DONE of {len(expected)} shards", "kinds": kinds,
                   "not_launched": missing, "did_not_complete": not_completed, "recovery": recovery,
                   "finished_with_exceptions": {s["shard"]: s["mixed_counts"] for s in shards if "mixed_counts" in s}})
    if recovery:
        report["notes"].append(LAUNCHER_HINT_NOTE)
    receipt_plan = state["step1"]["plan_sha256"] if args.step == "1" else recorded
    launches, _ = logged_launches(state, args.step, round_id, receipt_plan)
    receipts = instance_receipts(state, args.step, round_id, receipt_plan)
    check_launch_manifests(checks, out, receipt_launches(state, launches, receipts))
    unconfirmed = check_instances_recorded(checks, state, args.step, round_id, receipt_plan,
                                           shards, args.accept_unconfirmed_shard, recovery)
    if checks.ok:
        state.setdefault("after", {})[args.step] = {"checked_at": now(), "folder": str(folder),
                                                    "done": done_count, "shards": len(expected),
                                                    "accepted_unconfirmed_shards": unconfirmed}
        report["accepted_unconfirmed_shards"] = unconfirmed
        save_state(out, state)
    return checks, report


# ── what the launcher renders (review 3, design 2; review 4, B7) ─────────────

SHARD_LINE = re.compile(r"^Shard S(\d+): (\d+) repos .* market=(\S+) ", re.M)
INSTANCE_LINE = re.compile(r"^\s*Instance: (\S+) \(ARM64 Graviton3, (\d+) workers\)", re.M)
PINS_COUNT_LINE = re.compile(r"^>>> MG_REPO_PINS_FILE: (\d+) clone pins \(exact-commit re-scan\)$", re.M)
PINS_WRITE_LINE = re.compile(r"^Repository pins: would write (\S+) sha256=(\S*) \(recovery: verify only\)$", re.M)
FIELD = re.compile(r"\{\{([A-Z][A-Z0-9_]*)\}\}")
GUARD_FILE = "scripts/ec2/stall_guard.py"
# The template's per-shard fields, each filled from the plan, the state and
# this checker's literals; ATTEMPT and GUARD_PAYLOAD are compared by form.
FIELDS = {
    "ROUND": "the step's round id", "ENGINE": "the commit both steps scan", "SHARD": "the shard's number",
    "MAP": "the SHA-256 of the shard's repositories in the plan, one URL per line",
    "COUNT": "the shard's repository count", "NUM_SHARDS": "the step's shard count",
    "COLLISIONS": "the launcher's collision names for the step's repositories",
    "LIMIT_MINUTES": "the instance limit", "DEADLINE_SECONDS": "the hard deadline, the limit x 60",
    "WATCHDOG_SECONDS": "the watchdog, the limit x 60 - 120", "SCAN_TIMEOUT": "the owner's scan timeout",
    "WORKERS": "the policy's workers", "SEQUENCE_BASE": "1 in a render (a recovery's launch reserves a new range)",
    "PINS_SHA256": "the pins' value (with pins only)", "ATTEMPT": "the attempt id, by form (<UTC>-<pid>)",
    "GUARD_PAYLOAD": "the stall guard, decoded: HEAD's stall_guard.py as the launcher reduces it",
}
FORM_FIELDS = ("ATTEMPT", "GUARD_PAYLOAD")
# Every difference fails render_user_data; these rows say what it touches,
# by the fields of its line and by words of its text.
ROW_FIELDS = {"render_scan_timeout": {"SCAN_TIMEOUT"},
              "render_deadline": {"LIMIT_MINUTES", "DEADLINE_SECONDS", "WATCHDOG_SECONDS"},
              "render_stall_detector": {"GUARD_PAYLOAD", "LIMIT_MINUTES"}, "render_engine_round": {"ROUND", "ENGINE"},
              "render_instance": {"WORKERS"}}
ROW_WORDS = {"render_scan_timeout": re.compile(r"SCAN_TIMEOUT"),
             "render_deadline": re.compile(r"HARD_DEADLINE|shutdown|halt|mg_deadline_cancelled|watchdog|WATCHDOG"),
             "render_stall_detector": re.compile(r"mg_stall_guard|mg_guard|MG_GUARD_DIR|MG_INSTANCE_MAX_MINUTES|\bsg\b"),
             "render_engine_round": re.compile(r"ENGINE_REV|ROUND"), "render_instance": re.compile(r"WORKERS|INSTANCE_TYPE")}
ROW_TEXT = {"render_scan_timeout": "the scan timeout", "render_deadline": "the hard deadline and the watchdog",
            "render_stall_detector": "the stall detector (its payload, export and mg_guard)",
            "render_engine_round": "the engine commit and the round id", "render_instance": "the workers"}


def reduce_guard(tree: ast.Module) -> ast.Module:
    """The launcher's reduction of the stall guard before it embeds it
    (GUARD_PAYLOAD, launcher :283-317), repeated here to read the payload:
    no annotation on a function (def, not async def), an annotated assignment
    made plain (or pass), no typing or __future__ import at the top, no
    docstring."""
    for node in ast.walk(tree):
        if isinstance(node, ast.FunctionDef):
            node.returns = None
            for arg in [*node.args.posonlyargs, *node.args.args, *node.args.kwonlyargs, node.args.vararg,
                        node.args.kwarg]:
                if arg is not None:
                    arg.annotation = None
        for name, value in ast.iter_fields(node):
            if isinstance(value, list) and any(isinstance(item, ast.AnnAssign) for item in value):
                setattr(node, name, [ast.copy_location(
                    ast.Assign(targets=[item.target], value=item.value) if item.value is not None else ast.Pass(),
                    item) if isinstance(item, ast.AnnAssign) else item for item in value])
    tree.body = [node for node in tree.body
                 if not (isinstance(node, ast.ImportFrom) and node.module in ("typing", "__future__"))]
    for node in ast.walk(tree):
        if (isinstance(node, (ast.Module, ast.FunctionDef, ast.ClassDef)) and node.body
                and isinstance(node.body[0], ast.Expr) and isinstance(node.body[0].value, ast.Constant)
                and isinstance(node.body[0].value.value, str)):
            node.body = node.body[1:] or [ast.Pass()]
    return tree


GUARD_DUMP: dict[str, str] = {}


def guard_expected() -> str:
    """HEAD's stall_guard.py as the launcher embeds it, as an AST dump (the
    decoded payload is the same program; unparse and parse normalise both)."""
    if "dump" not in GUARD_DUMP:
        tree = reduce_guard(ast.parse(git("show", f"HEAD:{GUARD_FILE}").stdout))
        GUARD_DUMP["dump"] = ast.dump(ast.parse(ast.unparse(tree)))
    return GUARD_DUMP["dump"]


def payload_problem(payload: str) -> str:
    """Why an embedded stall-guard payload is not HEAD's guard ("" if it is)."""
    try:
        decoded = bz2.decompress(base64.b85decode(payload)).decode()
    except (ValueError, OSError, UnicodeDecodeError) as exc:
        return f"not a b85 bz2 payload ({exc})"
    try:
        tree = ast.parse(decoded)
    except SyntaxError as exc:
        return f"does not decode to Python ({exc.msg})"
    return "" if ast.dump(ast.parse(ast.unparse(tree))) == guard_expected() else (
        f"decodes to Python other than HEAD's {GUARD_FILE} as the launcher reduces it")


def form_ok(name: str, value: str) -> bool:
    return bool(weight_generator().ATTEMPT_TIME.fullmatch(value)) if name == "ATTEMPT" else not payload_problem(value)


def shape(line: str, fields: dict[str, str], open_: tuple[str, ...]) -> re.Pattern[str]:
    """A template line as a regex: its text literal, each field its expected
    value, except the open fields, each a group named g<n>_<FIELD>."""
    parts, last = [], 0
    for n, match in enumerate(FIELD.finditer(line)):
        parts.append(re.escape(line[last:match.start()]))
        name = match[1]
        parts.append(f"(?P<g{n}_{name}>.*?)" if name in open_ else re.escape(fields.get(name, "")))
        last = match.end()
    parts.append(re.escape(line[last:]))
    return re.compile("".join(parts), re.S)


def fill(line: str, fields: dict[str, str], forms: dict[str, str] | None = None) -> str:
    return FIELD.sub(lambda m: (forms or {}).get(m[1], fields.get(m[1], m[0])), line)


def compare_user_data(text: str, template: list[str], fields: dict[str, str]) -> list[dict[str, Any]]:
    """One rendered user data against the template filled with the plan's
    fields, as a whole file (review 4, B7): every difference, each naming its
    line and the fields it touches. The attempt id and the stall guard's
    payload are compared by form (a valid id; HEAD's guard)."""
    tokens = {name: f"\0{name}\0" for name in FORM_FIELDS}
    expected = [fill(line, fields, tokens) for line in template]
    actual = text.split("\n")
    form_lines = [line for line in template if any(f"{{{{{name}}}}}" in line for name in FORM_FIELDS)]
    normal = []
    for line in actual:
        for tline in form_lines:
            match = shape(tline, fields, FORM_FIELDS).fullmatch(line)
            if match:
                values = {key.split("_", 1)[1]: value for key, value in match.groupdict().items()}
                line = fill(tline, fields, {name: tokens[name] if form_ok(name, value) else value
                                            for name, value in values.items()})
                break
        normal.append(line)
    found = []
    for tag, i1, i2, j1, j2 in difflib.SequenceMatcher(None, expected, normal, autojunk=False).get_opcodes():
        if tag == "equal":
            continue
        pairs = list(zip(range(i1, i2), range(j1, j2), strict=False)) if tag == "replace" else []
        for i, j in pairs:
            names = [m[1] for m in FIELD.finditer(template[i])]
            match = shape(template[i], fields, tuple(names)).fullmatch(actual[j]) if names else None
            if match:
                wrong = [(key.split("_", 1)[1], value) for key, value in match.groupdict().items()
                         if not (form_ok(key.split("_", 1)[1], value) if key.split("_", 1)[1] in FORM_FIELDS
                                 else value == fields.get(key.split("_", 1)[1]))]
                found.append({"line": j + 1, "fields": {name for name, _ in wrong}, "texts": [template[i], actual[j]],
                              "text": f"line {j + 1}: " + ", ".join(
                                  f"{name} {value[:70]!r} ({payload_problem(value) if name == 'GUARD_PAYLOAD' else 'expected ' + repr(fields.get(name, 'a <UTC>-<pid> id'))})"
                                  for name, value in wrong)})
            else:
                found.append({"line": j + 1, "fields": set(names), "texts": [template[i], actual[j]],
                              "text": f"line {j + 1} differs from the template's line {i + 1}: {actual[j][:90]!r} "
                                      f"(template: {template[i][:90]!r})"})
        found += [{"line": j + 1, "fields": set(), "texts": [actual[j]],
                   "text": f"line {j + 1} is not in the template: {actual[j][:90]!r}"}
                  for j in range(j1 + len(pairs), j2)]
        found += [{"line": j1 + 1, "fields": {m[1] for m in FIELD.finditer(template[i])}, "texts": [template[i]],
                   "text": f"the template's line {i + 1} is missing: {template[i][:90]!r}"}
                  for i in range(i1 + len(pairs), i2)]
    return found


def difference_rows(difference: dict[str, Any]) -> set[str]:
    return {row for row, names in ROW_FIELDS.items() if names & difference["fields"]} | {
        row for row, words in ROW_WORDS.items() if any(words.search(text) for text in difference["texts"])}


def template_fields(k: int, urls: list[str], round_id: str, engine: str, num_shards: int, collisions: list[str],
                    minutes: int, pins_value: str) -> dict[str, str]:
    """The fields of shard k's user data, from the plan, the state and the
    literals (never from the rendered file)."""
    workers = launch_expectations().get("workers", {}).get("value", "missing")
    return {"ROUND": round_id, "ENGINE": engine, "SHARD": str(k), "MAP": shard_map(urls), "COUNT": str(len(urls)),
            "NUM_SHARDS": str(num_shards), "COLLISIONS": " ".join(collisions), "LIMIT_MINUTES": str(minutes),
            "DEADLINE_SECONDS": str(minutes * 60), "WATCHDOG_SECONDS": str(minutes * 60 - 120),
            "SCAN_TIMEOUT": str(SCAN_TIMEOUT_SECONDS), "WORKERS": str(workers), "SEQUENCE_BASE": "1",
            "PINS_SHA256": pins_value}


def to_template(text: str, fields: dict[str, str]) -> str:
    """A rendered user data with its fields replaced by {{NAME}}: the values
    the generator chose for this render, found by their shapes."""
    text, count = re.subn(r'(?<=b85decode\(")[^"]+(?="\))', "{{GUARD_PAYLOAD}}", text)
    if count != 1:
        raise ValueError(f"{count} stall-guard payloads in the rendered user data")
    for name in ("PINS_SHA256", "MAP", "ENGINE", "ATTEMPT", "ROUND"):
        if fields.get(name, "none") != "none":
            text = text.replace(fields[name], f"{{{{{name}}}}}")
    shaped = (
        (rf'(?<=SHARD_COUNT="){fields["COUNT"]}(?=")', "COUNT"), (rf'(?<= expected=){fields["COUNT"]}(?= )', "COUNT"),
        (rf'(?<=SHARD="){fields["SHARD"]}(?=")', "SHARD"),
        (rf'(?<=[-_]S){fields["SHARD"]}(?=[-_.])', "SHARD"),
        (rf'(?<=Shard S\$SHARD/){fields["NUM_SHARDS"]}(?= \()', "NUM_SHARDS"),
        (rf'(?<=COLLISION_NAMES="){re.escape(fields["COLLISIONS"])}(?=")', "COLLISIONS"),
        (rf'(?<=--collisions "){re.escape(fields["COLLISIONS"])}(?=")', "COLLISIONS"),
        (rf'(?<=MG_INSTANCE_MAX_MINUTES="){fields["LIMIT_MINUTES"]}(?=")', "LIMIT_MINUTES"),
        (rf'(?<=\( sleep ){fields["DEADLINE_SECONDS"]}(?=; timeout 15 /sbin/shutdown)', "DEADLINE_SECONDS"),
        (rf'(?<=; sleep ){fields["WATCHDOG_SECONDS"]}(?= & _timer=)', "WATCHDOG_SECONDS"),
        (rf'(?m)(?<=^SCAN_TIMEOUT="){fields["SCAN_TIMEOUT"]}(?="$)', "SCAN_TIMEOUT"),
        (rf'(?m)(?<=^WORKERS="){fields["WORKERS"]}(?="$)', "WORKERS"),
        (rf'(?<=MG_SCAN_SEQUENCE_BASE="){fields["SEQUENCE_BASE"]}(?=")', "SEQUENCE_BASE"))
    for pattern, name in shaped:
        text = re.sub(pattern, f"{{{{{name}}}}}", text)
    stray = sorted({m[1] for m in FIELD.finditer(text)} - set(FIELDS))
    if stray:
        raise ValueError(f"the rendered user data holds {{{{...}}}} text that is not a field: {stray}")
    return text


def make_template(work: Path) -> tuple[dict[str, Any], list[str]]:
    """The render template (review 4, B7) from the launcher's own
    validate-only renders at HEAD: the full plan without and with pins, and
    two lists, at different limits, round ids and attempts; every shard of
    every render is then compared with it. (template, problems)."""
    head = git("rev-parse", "HEAD").stdout.strip()
    corpus = corpus_urls()
    names = collision_names(corpus)
    pins_path = work / "pins.json"
    pins_path.write_text(json.dumps({helper_name(u, names): sha256(u.encode())[:40] for u in corpus}))
    pins_value = pins_reading(pins_path.read_bytes())[0]
    listed = work / "list.txt"
    listed.write_text("".join(f"{u}\n" for u in corpus[:3]))
    full_shards = int(re.findall(r"^NUM_SHARDS=([0-9]+)$", LAUNCHER.read_text(), re.M)[0])
    common = {"MG_SCAN_BRANCH": head, "MG_SCAN_TIMEOUT": str(SCAN_TIMEOUT_SECONDS), "MG_SCAN_SUBNET_SPREAD": "1"}
    renders = {  # name: (round id, attempt, minutes, pins, list)
        "full": ("tmpl-full-r1", "20990101T000000Z-1111", 450, False, False),
        "full-pins": ("tmpl-pins-r2", "20990102T000000Z-2222", 480, True, False),
        "list-pins": ("tmpl-list-r3", "20990103T000000Z-3333", 330, True, True),
        "list": ("tmpl-list-r4", "20990104T000000Z-4444", 360, False, True)}
    variants: dict[str, list[str]] = {}
    checked: list[tuple[str, Path, dict[str, str], str]] = []
    problems: list[str] = []
    recovery_renders = {"recover": ("tmpl-recover-r5", "20990105T000000Z-5555", 330, False, True),
                        "recover-pins": ("tmpl-recover-r6", "20990106T000000Z-6666", 360, True, True)}
    for name, (round_id, attempt, minutes, pins, by_list) in {**renders, **recovery_renders}.items():
        values = {**common, "MG_INSTANCE_MAX_MINUTES": str(minutes), "MG_SCAN_ATTEMPT_ID": attempt,
                  **({"MG_REPO_PINS_FILE": str(pins_path)} if pins else {}),
                  **({"MG_REPOS_FILE": str(listed), "MG_NUM_SHARDS": "3"} if by_list else {})}
        recovery = ("20990101T000000Z-1111", recovery_sequence("1")) if name in recovery_renders else None
        if recovery:
            values["MG_ONLY_SHARDS"] = "2"
        done, folder, _, calls = run_render_child(work, work, round_id, values, name, recovery)
        if done.returncode != 0 or calls:
            problems.append(f"{name}: the launcher's render exited {done.returncode} with {len(calls)} aws calls: "
                            f"{(done.stdout + done.stderr).strip().splitlines()[-1:]}")
            continue
        repos = corpus[:3] if by_list else corpus
        for path in sorted(folder.glob("shard-S*.sh"), key=lambda p: int(p.name[7:-3])):
            k = int(path.name[7:-3])
            urls = (folder / "repo-lists" / f"shard-S{k}.txt").read_text().splitlines()
            fields = {**template_fields(k, urls, round_id, head, 3 if by_list else full_shards, collision_names(repos),
                                        minutes, pins_value if pins else "none"), "ATTEMPT": attempt}
            if recovery:
                fields["SEQUENCE_BASE"] = recovery[1]
            variant = "with_pins" if pins else "without_pins"
            if variant not in variants and not by_list and k == 1:
                variants[variant] = to_template(path.read_text(), fields).split("\n")
            checked.append((name, path, fields, variant))
    for name, path, fields, variant in checked:
        if variant not in variants:
            problems.append(f"no {variant} template was made")
            break
        differences = compare_user_data(path.read_text(), variants[variant], fields)
        problems += [f"{name} {path.name}: {d['text']}" for d in differences[:3]]
    template = {"schema_version": TEMPLATE_SCHEMA,
                "about": "Every rendered shard-S<k>.sh must equal one variant with its {{FIELD}}s filled from the plan, "
                         "the state and the checker's literals; made by `round_two_step_check.py digest "
                         "--write-template` from the launcher's own validate-only renders at the reviewed commit.",
                "generated_from": {"launcher_sha256_hashed_part": sha256(launch_code_bytes(LAUNCHER_FILE,
                                                                                           LAUNCHER.read_bytes())),
                                   "stall_guard_sha256": file_sha(ROOT / GUARD_FILE),
                                   "shards_compared": len(checked)},
                "fields": FIELDS, "variants": variants}
    return template, problems


def load_template() -> tuple[dict[str, list[str]], str]:
    try:
        data = json.loads((ROOT / TEMPLATE_FILE).read_text())
    except (OSError, ValueError) as exc:
        return {}, f"the render template {TEMPLATE_FILE} is unreadable: {exc}"
    variants = data.get("variants") if data.get("schema_version") == TEMPLATE_SCHEMA else None
    if not isinstance(variants, dict) or set(variants) != {"with_pins", "without_pins"}:
        return {}, f"the render template {TEMPLATE_FILE} is not a {TEMPLATE_SCHEMA} with both variants"
    return variants, ""


def transport_template(template: list[str], digest: str) -> list[str]:
    if template[-4:] != [
        'REPO_PINS=$(cat /tmp/mg_pins)',
        '[ -r /opt/MetricGuard/scripts/ec2/run_active_findings_shard.sh ] || { echo "ERROR: shard helper missing or unreadable"; exit 1; }',
        'source /opt/MetricGuard/scripts/ec2/run_active_findings_shard.sh',
        '',
    ]:
        raise ValueError("source transport render requires the reviewed pinned helper template")
    return [*template[:-4], f"MG_FLEET_SOURCE={digest}", "source scripts/ec2/run_active_findings_shard.sh", ""]


def step_plan(state: dict[str, Any], step: str) -> dict[str, Any]:
    """A step's round id, the commit its checkout is at, its shards (number,
    URLs) from the recorded list or plan, its shard count, its REPOS (for the
    collision names), and that file's problem ("" when it hashes as recorded)."""
    assignment = state[f"step{step}"].get("assignment", {})
    assignment_issue = assignment_problem(assignment)
    if step == "1":
        source, recorded = Path(state["step1"]["list"]), state["step1"]["list_sha256"]
        data = source.read_bytes() if source.is_file() else b""
        urls = data.decode(errors="replace").split("\n")[:-1]
        return {"round": state["round1"], "at": state["commit"], "shards": [(k, [u]) for k, u in enumerate(urls, 1)],
                "num_shards": len(urls), "repos": urls, "sha256": state["step1"]["plan_sha256"],
                **({"assignment": assignment} if assignment else {}),
                "problem": assignment_issue if sha256(data) == recorded else f"{source} does not hash as recorded"}
    source, recorded = Path(state["between"]["plan"]), state["between"]["plan_sha256"]
    data = source.read_bytes() if source.is_file() else b""
    found = {"round": state["step2"]["round2"], "at": state["step2"]["record_commit"], "shards": [], "num_shards": 0,
             "repos": corpus_urls(), "sha256": recorded, **({"assignment": assignment} if assignment else {}),
             "problem": assignment_issue if sha256(data) == recorded else f"{source} does not hash as recorded"}
    if not found["problem"]:
        plan = json.loads(data)
        if assignment:
            found["repos"] = [url for url in found["repos"] if url in plan["audit"]["repos"]]
        planned = plan["step2"]["shards"]
        found.update(shards=[(int(s["shard"]), [r["url"] for r in s["repos"]]) for s in planned if s["repos"]],
                     num_shards=len(planned))
        collisions = collision_names(found["repos"])
        conflicts = [
            f"S{k}: {', '.join(paths)}"
            for k, urls in found["shards"]
            if (paths := weight_generator().report_path_conflicts([helper_name(u, collisions) for u in urls]))
        ]
        if conflicts:
            found["problem"] = f"{source} assigns conflicting report paths: {'; '.join(conflicts)}"
    return found


def supplement_inventory(
    folder: Path, plan: dict[str, Any], engine: str, spread: str, pins: tuple[str, dict[str, str]],
) -> dict[str, dict[str, Any]]:
    """Read every original shard against its checked assignment and source pins."""
    expected = plan["shards"]
    present = {path.name for path in folder.glob("shard-S*") if path.is_dir()}
    if ((folder / "_corpus.txt").read_bytes() != "".join(f"{url}\n" for url in plan["repos"]).encode()
            or present != {f"shard-S{k}" for k, _ in expected}):
        raise ValueError("the original corpus or shard inventory differs from the checked plan")
    if pins[0] == "none" or file_sha(folder / "_repo_pins.txt") != pins[0]:
        raise ValueError("the original round must have the checked source pins")
    collisions = collision_names(plan["repos"])
    inventory = {}
    assignment = plan.get("assignment", {})
    for k, urls in expected:
        shard = folder / f"shard-S{k}"
        result = read_shard(shard, k, urls, plan["round"], engine, spread, "fresh supplement", pins,
                            **({"assignment_sha": assignment["file_sha256"]} if assignment else {}))
        problems = result["problems"] + result["pin_problems"]
        if problems:
            raise ValueError(f"S{k}: {'; '.join(problems)}")
        if file_sha(shard / "repos.txt") != shard_map(urls) or len(result["rows"]) != len(urls):
            raise ValueError(f"S{k}: incomplete or mismatched terminal inventory")
        for url, row in zip(urls, result["rows"], strict=True):
            name = helper_name(url, collisions)
            scanned = row.get("scanned")
            status = row.get("status")
            if (row.get("url") != url or row.get("name") != name or type(scanned) is not bool
                    or not isinstance(status, str)
                    or status not in {"SCANNED", "NOT_REACHED", "FAILED", "TIMED_OUT", "INTERRUPTED",
                                      "CLONE_FAILED", "INSTANCE_DEADLINE", "TERMINATED", "STALLED"}
                    or scanned != (status == "SCANNED") or (result["markers"] == ["_DONE"] and not scanned)):
                raise ValueError(f"S{k}: {url} has an unconfirmed terminal status")
            pin = pins[1].get(name, "")
            if url in inventory or not SHA.fullmatch(pin):
                raise ValueError(f"S{k}: duplicate repository or missing source pin: {url}")
            inventory[url] = {"name": name, "pin": pin, "shard_map_sha256": shard_map(urls), "scanned": scanned,
                              "outcome": row.get("outcome"), "status": status}
    if set(inventory) != set(plan["repos"]):
        raise ValueError("the terminal inventory does not cover the original corpus")
    return inventory


def supplement_exclusions(
    plan: dict[str, Any], eligible: dict[str, dict[str, Any]], selected: list[str],
    path: Path | None, digest: str | None,
) -> list[dict[str, Any]]:
    """Bind each deliberate omission to the exact original map and source."""
    if len(selected) != len(set(selected)) or not set(selected) <= eligible.keys():
        raise ValueError("the proposed list includes duplicate or ineligible repositories")
    omitted = eligible.keys() - set(selected)
    if path is None and not omitted:
        return []
    if path is None or not digest:
        raise ValueError("every omitted repository requires a recorded owner exclusion and its file digest")
    data = path.read_bytes()
    if sha256(data) != digest:
        raise ValueError(f"{path}: approval file digest differs from the reviewed digest")
    record = weight_generator().json_object(data, path)
    rows = record.get("exclusions")
    if (record.get("schema_version") != SUPPLEMENT_EXCLUSIONS_SCHEMA or record.get("round") != plan["round"]
            or record.get("plan_sha256") != plan["sha256"] or not isinstance(rows, list)):
        raise ValueError(f"{path}: exclusion record does not bind the original round and plan")
    seen = set()
    for row in rows:
        url = row.get("url") if isinstance(row, dict) else None
        if not isinstance(url, str) or url not in omitted or url in seen:
            raise ValueError(f"{path}: unexpected or duplicate exclusion: {url!r}")
        if any(row.get(key) != eligible[url][key] for key in ("pin", "shard_map_sha256")):
            raise ValueError(f"{path}: {url}: source pin or shard map differs from the original")
        if any(not isinstance(row.get(key), str) or not row[key].strip()
               for key in ("approved_by", "reason", "approved_at")):
            raise ValueError(f"{path}: {url}: approval requires who, when and a reason")
        if not re.fullmatch(r"\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z", row["approved_at"], re.ASCII):
            raise ValueError(f"{path}: {url}: approved_at must be a UTC timestamp")
        time.strptime(row["approved_at"], "%Y-%m-%dT%H:%M:%SZ")
        seen.add(url)
    if seen != omitted:
        raise ValueError(f"{path}: exclusions do not cover the omitted repositories: {sorted(omitted - seen)}")
    return rows


def check_supplement_output_paths(checks: Checks, args: argparse.Namespace, out: Path) -> bool:
    """Keep the supplement's inputs and outputs separate from the original evidence."""
    try:
        out = out.resolve()
        original = [args.round_folder.resolve(), out]
        inputs = {}
        for option, path in (("--repo-list", args.repo_list), ("--exclusions", args.exclusions)):
            if path is None:
                continue
            resolved = path.resolve()
            roots = under_temporary(resolved, original)
            if roots:
                raise ValueError(f"{option} {path} resolves to {resolved} inside original evidence: {roots}")
            if resolved.is_file() and (info := resolved.stat()).st_nlink > 1:
                for root in original:
                    for source in root.rglob("*"):
                        if not source.is_symlink() and file_identity(source) == (info.st_dev, info.st_ino):
                            raise ValueError(f"{option} {path} is hard-linked to original evidence: {source}")
            inputs[option] = resolved
        protected = [*original, *inputs.values()]
        destination = (args.supplement_out or out.with_name(f"{out.name}-supplements")).resolve()
        final = destination / f"supplement-{args.supplement_round}"
        work = destination / f"{final.name}.pending"
        report = args.json
        paths = [destination, destination / "check_supplement.json", final, work]
        if report is not None:
            paths.append(report)
        for directory in (final, work):
            if directory.is_dir() and not directory.is_symlink():
                paths.extend(directory.rglob("*"))
        links = {}
        for path in paths:
            resolved = path.resolve()
            roots = under_temporary(resolved, protected)
            if roots or (path in (final, work) and any(under_temporary(root, [resolved]) for root in protected)):
                raise ValueError(f"{path} resolves to {resolved} and overlaps original evidence: {protected}")
            if resolved.is_file() and (info := resolved.stat()).st_nlink > 1:
                links[info.st_dev, info.st_ino] = path
        if links:
            for root in protected:
                for path in root.rglob("*"):
                    if (alias := links.get(file_identity(path))) is not None:
                        raise ValueError(f"{alias} is hard-linked to original evidence: {path}")
        if report is not None:
            resolved = report.resolve()
            if under_temporary(resolved, [final.resolve(), work.resolve()]):
                raise ValueError(f"--json {report} overlaps the supplement plan or render")
            args.json = resolved
        args.repo_list = inputs["--repo-list"]
        args.exclusions = inputs.get("--exclusions")
        args.supplement_out = destination
    except (OSError, RuntimeError, ValueError) as exc:
        return checks.add("supplement_output_paths", False, str(exc), "the supplement output paths")
    return checks.add("supplement_output_paths", True, f"{destination}: separate from the original evidence",
                      "the supplement output paths")


def supplement(args: argparse.Namespace) -> tuple[Checks, dict[str, Any]]:
    """Review a fresh same-source subset without changing the original round or issuing a launch."""
    checks = Checks()
    report: dict[str, Any] = {"commands": [], "accepted": [], "notes": []}
    out = args.out.resolve()
    destination = args.supplement_out
    state, problem = load_state(out)
    if not same_values(checks, state, problem, out, {},
                       ("step1",) if args.step == "1" else ("step1", "between", "step2")):
        return checks, report
    assert state is not None
    plan = step_plan(state, args.step)
    engine = state["commit"]
    fresh = args.supplement_round
    check_round_binds(checks, fresh, engine, "the original engine")
    used = {state["round1"], state.get("step2", {}).get("round2")}
    checks.add("fresh_round", fresh not in used, f"{fresh}: original checked rounds {sorted(r for r in used if r)}",
               "the state and the requested supplement round")
    checks.add("original_plan", not plan["problem"], plan["problem"] or plan["sha256"], "the original plan")
    check_clean(checks)
    check_modules(checks)
    check_launch_code(checks, args.launch_code_sha256)
    pins = check_pins_copy(checks, state)
    if not checks.ok:
        return checks, report
    try:
        inventory = supplement_inventory(args.round_folder, plan, engine, state["subnet_spread"], pins)
        eligible = {url: row for url, row in inventory.items() if (
            not row["scanned"] if args.scope == "missing-scans" else row["outcome"] == "held"
        )}
        data = args.repo_list.read_bytes()
        selected = data.decode("ascii").split("\n")[:-1]
        if not selected or not data.endswith(b"\n") or any(not url for url in selected):
            raise ValueError("the supplement list must have one original URL per line and a final newline")
        excluded = supplement_exclusions(plan, eligible, selected, args.exclusions, args.exclusions_sha256)
    except (OSError, ValueError) as exc:
        checks.add("supplement_selection", False, str(exc), "original inventory, pins, list and approval file")
        return checks, report
    checks.add("supplement_selection", True, f"{len(selected)} selected and {len(excluded)} approved omissions",
               "original inventory, pins, list and approval file")
    work = pending(destination, f"supplement-{fresh}")
    original_corpus = work / "original-corpus.txt"
    original_corpus.write_text("".join(f"{url}\n" for url in plan["repos"]))
    list_copy = work / "repos.txt"
    list_copy.write_bytes(data)
    values = {"MG_REPOS_FILE": str(list_copy), "MG_NUM_SHARDS": str(min(STEP2_SHARDS, len(selected))),
              "MG_SCAN_BRANCH": engine, "MG_SCAN_TIMEOUT": str(SCAN_TIMEOUT_SECONDS),
              "MG_SCAN_SUBNET_SPREAD": state["subnet_spread"], "MG_REPO_PINS_FILE": state_pins(state)["copy"]}
    preview = run_preview(checks, work, work, fresh, values, original_corpus=original_corpus)
    if preview is None:
        return checks, report
    check_preview_values(checks, preview, fresh, engine, int(values["MG_NUM_SHARDS"]))
    collisions = collision_names(plan["repos"])
    planned = [s["repos"] for s in preview["shards"]]
    placements = [row for shard in planned for row in shard]
    placed = sorted(row["url"] for row in placements)
    problems = [row["url"] for row in placements if row["url"] not in eligible
                or row["name"] != eligible[row["url"]]["name"]
                or pins[1].get(row["name"]) != eligible[row["url"]]["pin"]
                or type(row["estimate_seconds"]) is not int or not 0 <= row["estimate_seconds"] <= PLAN_LIMIT_SECONDS]
    conflicts = [path for group in planned for path in
                 weight_generator().report_path_conflicts([row["name"] for row in group])]
    if not checks.add("supplement_map", placed == sorted(selected) and not problems and not conflicts,
                      f"{len(placed)} placements; invalid names or weights: {problems}; collisions: {conflicts}",
                      "preview.json and list"):
        return checks, report
    weights = [[r["estimate_seconds"] for r in group] for group in planned]
    rule, _ = timeout_rule_minutes(weights)
    minutes = max(INSTANCE_FLOOR_MINUTES, rule, launcher_limits_need(weights)[1])
    values["MG_INSTANCE_MAX_MINUTES"] = str(minutes)
    done, rendered, sizes, calls = run_render_child(
        work, work, fresh, {**values, "MG_SCAN_ATTEMPT_ID": MAX_ATTEMPT}, "supplement", original_corpus=original_corpus,
    )
    variants, template_problem = load_template()
    render_problems = [template_problem] if template_problem else []
    for k, group in enumerate(planned, 1):
        urls = [r["url"] for r in group]
        payload = rendered / f"shard-S{k}.sh"
        roster = rendered / "repo-lists" / f"shard-S{k}.txt"
        fields = template_fields(k, urls, fresh, engine, len(planned), collisions, minutes, pins[0])
        fields["ATTEMPT"] = MAX_ATTEMPT
        if not roster.is_file() or file_sha(roster) != shard_map(urls) or not payload.is_file():
            render_problems.append(f"S{k}: missing payload or different repository map")
        elif not template_problem:
            render_problems.extend(f"S{k}: {row['text']}" for row in
                                   compare_user_data(payload.read_text(), variants["with_pins"], fields))
    checks.add("supplement_render", not done.returncode and not calls and not render_problems,
               f"rc {done.returncode}; {len(calls)} AWS calls; {len(planned)} shards; {render_problems[:6]}", str(sizes))
    if checks.ok:
        promote(destination, f"supplement-{fresh}")
        report["supplement"] = {"round": fresh, "engine": engine, "source_round": plan["round"],
                                "source_plan_sha256": plan["sha256"], "original_repositories": len(inventory),
                                "scope": args.scope, "repo_list_sha256": sha256(data), "pins_sha256": pins[0],
                                "repositories": [{"url": url, "name": eligible[url]["name"], "pin": eligible[url]["pin"]}
                                                 for url in selected],
                                "exclusions": excluded, "exclusions_sha256": args.exclusions_sha256,
                                "plan": str(destination / f"supplement-{fresh}" / "preview.json")}
    return checks, report


def aws_cli_problems() -> list[str]:
    """Review 4, merge condition 6 (H11): what would let the operator's AWS CLI
    rewrite a launch call, read from disk with no AWS call: an alias file, a
    [plugins] section in the configuration."""
    home = Path(os.environ.get("HOME", "~")).expanduser()
    config = Path(os.environ.get("AWS_CONFIG_FILE") or home / ".aws" / "config")
    problems = []
    for alias in dict.fromkeys((home / ".aws" / "cli" / "alias", config.parent / "cli" / "alias")):
        if alias.is_file() and alias.read_text(errors="replace").strip():
            problems.append(f"{alias} is not empty: an alias can rewrite `aws ec2 run-instances`")
    if config.is_file() and re.search(r"^\s*\[\s*plugins\s*\]", config.read_text(errors="replace"), re.M):
        problems.append(f"{config} has a [plugins] section: a plugin can rewrite any call")
    return problems


INSTANCE_ID_PATTERN = r"i-(?:[0-9a-f]{8}|[0-9a-f]{17})"
INSTANCE_ID = re.compile(INSTANCE_ID_PATTERN)
IDS_PROGRAM = ('import json,re,sys;d=json.load(open(sys.argv[1]));'
               'ids=[i["InstanceId"] for r in d["Reservations"] for i in r["Instances"]];'
               f'all(isinstance(i,str) and re.fullmatch({INSTANCE_ID_PATTERN!r},i) for i in ids) '
               'or sys.exit("invalid saved instance id");'
               'print(*ids,sep="\\n")')
ATTRIBUTE_ID_PROGRAM = 'import json,sys;sys.exit(json.load(sys.stdin)["InstanceId"] != sys.argv[1])'


def attribute_paths(out: Path, round_id: str, instance: str) -> tuple[Path, Path]:
    if not INSTANCE_ID.fullmatch(instance):
        raise ValueError(f"invalid instance ID {instance!r}")
    folder = out / "launch"
    return folder / f"{round_id}-{instance}-userData.json", folder / f"{round_id}-{instance}-shutdown.json"


def attribute_loop(out: Path, round_id: str, describe: Path) -> str:
    """Save each verified query atomically and report every instance's result."""
    python = shlex.quote(sys.executable)
    return (f"(cd {shlex.quote(str(out / 'launch'))} && ids=$({python} -c "
            f"{shlex.quote(IDS_PROGRAM)} {shlex.quote(str(describe))}) && {{ failed=0; "
            'while IFS= read -r i; do [ -n "$i" ] || continue; saved=; '
            'for kind in userData shutdown; do attribute="$kind"; '
            '[ "$kind" != shutdown ] || attribute=instanceInitiatedShutdownBehavior; '
            f'file="{round_id}-$i-$kind.json"; '
            'if tmp=$(mktemp "$file.XXXXXX") && aws ec2 describe-instance-attribute '
            '--region us-east-1 --instance-id "$i" --attribute "$attribute" --output json > "$tmp" '
            f'&& {python} -c {shlex.quote(ATTRIBUTE_ID_PROGRAM)} "$i" < "$tmp" '
            '&& mv -f -- "$tmp" "$file"; then saved="$saved $kind=saved"; '
            'else rm -f -- "$tmp"; saved="$saved $kind=unavailable"; failed=1; fi; done; '
            """printf '%s:%s\\n' "$i" "$saved"; done <<< "$ids"; exit "$failed"; })   # NOT RUN: """
            "read-only, inside the session, after the describe-instances answer is saved")


def saved_attribute(path: Path, iid: str, field: str) -> tuple[str | None, str, str]:
    """Return a value, a missing-file diagnostic, or a wrong-evidence diagnostic."""
    try:
        body = path.read_bytes()
    except OSError as exc:
        return None, str(exc), ""
    if not body.strip():
        return None, f"{path}: empty", ""
    try:
        data = json.loads(body)
        if data["InstanceId"] != iid:
            raise ValueError("attribute file names a different instance")
        value = data[field]["Value"]
        if not isinstance(value, str):
            raise ValueError(f"{field}.Value is not a string")
        return value, "", ""
    except (ValueError, KeyError, TypeError) as exc:
        return None, "", f"{path}: {exc}"


def render(args: argparse.Namespace) -> tuple[Checks, dict[str, Any]]:
    """The launcher's own validate-only render of the printed command, read
    back (review 3; review 4, B7): the launch values derived again; every
    shard spot; every rendered user data equal, as a whole file, to the
    template with the plan's fields (the scan timeout, the deadline and
    watchdog, the stall detector, the engine and round, the workers named
    when they differ); the pins lines; the AWS CLI configuration; the plan's
    repositories and shard count; the budget. Only on a pass does it print
    the launch."""
    checks = Checks()
    report: dict[str, Any] = {"commands": [], "accepted": [], "notes": []}
    out = args.out.absolute()
    if not check_out_location(checks, out):
        return checks, report
    out = out.resolve()
    check_modules(checks)
    state, problem = load_state(out)
    if state is not None:
        state["out"] = str(out)
    need = ("step1",) if args.step == "1" else ("step1", "between", "step2")
    admitted, checker = follow_on_state(checks, state, problem, out,
                                        {"checker_code_sha256": GIVEN["checker_code_sha256"]}, need)
    if not admitted:
        return checks, report
    assert state is not None
    plan = step_plan(state, args.step)
    round_id, engine = plan["round"], state["commit"]
    at = checker.get("commit", plan["at"]) if args.step == "1" else plan["at"]
    check_head(checks, at)
    check_clean(checks)
    check_launch_code(checks, args.launch_code_sha256, state.get("launch_code_sha256"))
    pins_value, pins = check_pins_copy(checks, state)
    aws = aws_cli_problems()
    checks.add("aws_cli_config", not aws, "; ".join(aws) or "no AWS CLI alias file and no [plugins] section in the "
               "configuration (read from disk, no AWS call)", "~/.aws/cli/alias, AWS_CONFIG_FILE or ~/.aws/config")
    derived = derived_launch_values(state, args.step)
    recorded = state["step1" if args.step == "1" else "step2"]["values"]
    differ = [f"{k}={recorded.get(k)!r} (derived {derived.get(k)!r})" for k in sorted(set(derived) | set(recorded))
              if derived.get(k) != recorded.get(k)]
    names = collision_problems(plan["repos"]) if args.step == "1" and not plan["problem"] else []
    checks.add("render_values", not differ and not plan["problem"] and not names, "; ".join(
        ([plan["problem"]] if plan["problem"] else []) + [f"the state's launch value {d}" for d in differ] + names)
        or "the state's launch values equal those derived again from the commit, the hash-checked "
        + ("list" if args.step == "1" else "plan") + ", the owner's timeout and the pins copy",
        "the state, the step's list or plan, the pins copy")
    expected = {k: urls for k, urls in plan["shards"] if args.shard in (None, k)}
    supplied = getattr(args, "recover_from", None)
    recovery = tuple(supplied) if supplied else None
    recovery_ok = ((args.shard is None and recovery is None) or
                   (args.shard is not None and recovery is not None
                    and re.fullmatch(r"[0-9]{8}T[0-9]{6}Z-[0-9]{1,10}", recovery[0])
                    and re.fullmatch(r"[1-9][0-9]{9,19}", recovery[1])))
    if not checks.add("recovery_sequence", bool(recovery_ok),
                      f"render sequence {recovery[1]}" if recovery_ok and recovery else
                      "initial sequence 1" if recovery_ok else "a recovery needs the printed --recover-from values",
                      "the recovery's previous _LAUNCH and the checked command"):
        return checks, report
    generation = launch_generation(state, args.step, round_id, args.shard)
    # The full step's validate-only command always writes to staging. Each
    # success keeps a separate copy of exactly the bytes this check read.
    paths = render_paths(out, round_id, args.shard, generation if args.shard is not None else 1)
    log_text = paths["log"].read_text(errors="replace") if paths["log"].is_file() else ""
    assignment = plan.get("assignment", {})
    if assignment:
        receipt = f"Fleet assignment: step={args.step} sha256={assignment['file_sha256']}"
        found_receipts = [line for line in log_text.splitlines() if line.startswith("Fleet assignment:")]
        checks.add("render_assignment", found_receipts == [receipt], receipt, str(paths["log"]))
    try:
        python_id = launch_python()
        interpreter_problem = ("render report did not record this launch interpreter; run the printed render script "
                               f"again with PATH selecting {python_id}" if PYTHON_ID_LINE.findall(log_text) !=
                               [python_id] else "")
    except (ValueError, OSError, subprocess.SubprocessError) as exc:
        python_id, interpreter_problem = "", str(exc)
    checks.add("launch_python", not interpreter_problem, interpreter_problem or python_id,
               f"{paths['log']} and the scrubbed launch PATH")
    markets = {int(m[1]): (m[3], m[0]) for m in SHARD_LINE.finditer(log_text)}
    files = {int(p.name[7:-3]): p for p in paths["dir"].glob("shard-S*.sh")} if paths["dir"].is_dir() else {}
    report_rows_ = {int(r[3][1:]): r for r in report_rows(paths["report"]) if r[3][1:].isdigit()}
    problems = []
    if args.shard is not None and args.shard not in dict(plan["shards"]):
        problems.append(f"S{args.shard} is not a shard of step {args.step}'s plan")
    for what, have in (("'Shard S<k>:' lines in the render log", set(markets)), ("rendered user data files",
                                                                                 set(files)),
                       ("report rows", set(report_rows_))):
        if have != set(expected):
            problems.append(f"{what}: {sorted(have)[:8]}, the plan's: {sorted(expected)[:8]}")
    if not checks.add("render_shards", not problems and bool(expected), "; ".join(problems) or (
            f"{len(expected)} shards rendered, the plan's {'shard' if args.shard else 'shards'}, from {paths['log']}"),
            f"{paths['log']}, {paths['dir']}, {paths['report']}"):
        checks.skip("render_user_data", "not read: the render's output is not the plan's (run the printed render line)")
        return checks, report
    minutes = int(derived["MG_INSTANCE_MAX_MINUTES"])
    workers = launch_expectations().get("workers", {}).get("value", "missing")
    instance = launch_expectations().get("preview", {}).get("instance_type", {}).get("value")
    variants, template_problem = load_template()
    template = variants.get("with_pins" if pins_value != "none" else "without_pins", [])
    if assignment and not plan["problem"] and not template_problem:
        try:
            source = fleet_assignment_module().object_from_bytes(Path(assignment["copy"]).read_bytes())
            if source["audit"].get("source_transports"):
                template = transport_template(template, assignment["file_sha256"])
        except (OSError, ValueError, KeyError, TypeError) as exc:
            template_problem = str(exc)
    collisions = collision_names(plan["repos"])
    found: dict[str, list[str]] = {}
    rendered = {}
    wrong_repos, not_spot, over_budget = [], [], []
    budget_name = "USER_DATA_INTERNAL_BUDGET_BYTES" if assignment or args.step == "2" else "USER_DATA_LIMIT_BYTES"
    budget = int(weight_generator().launcher_constant(LAUNCHER.read_text(), budget_name))
    for k, urls in sorted(expected.items()):
        listed = (paths["dir"] / "repo-lists" / f"shard-S{k}.txt")
        got = listed.read_text().splitlines() if listed.is_file() else None
        if got != urls:
            wrong_repos.append(f"S{k}: {got[:3] if got else got} (the plan's {urls[:3]})")
        if markets[k][0] != MARKET:
            not_spot.append(f"S{k} market={markets[k][0]} (render log: {markets[k][1].strip()[:90]})")
        row = report_rows_[k]
        if row[9] not in ("OK", "WARN") or row[1] != engine or row[0] != round_id:
            over_budget.append(f"S{k}: {row[0]} {row[1][:9]} {row[5]} bytes {row[9]}")
        if template_problem:
            continue
        fields = template_fields(k, urls, round_id, engine, plan["num_shards"], collisions, minutes, pins_value)
        if recovery:
            fields["SEQUENCE_BASE"] = recovery[1]
        data = files[k].read_bytes()
        actual_size = len(data.removesuffix(b"\n"))
        attempt_ids = ATTEMPT_LINE.findall(data.decode(errors="surrogateescape"))
        if (row[5] != str(actual_size) or len(attempt_ids) != 1 or len(attempt_ids[0]) > ATTEMPT_WIDTH):
            over_budget.append(f"S{k}: byte count or attempt width differs from the render")
        else:
            worst = actual_size + ATTEMPT_WIDTH - len(attempt_ids[0])
            if recovery is None and (args.step == "2" or state.get("fleet_audit", {}).get("split_reservations")):
                worst += (20 if assignment else len(recovery_sequence("1"))) - len("1")
            if worst > budget:
                over_budget.append(f"S{k}: {actual_size} rendered bytes require {worst} including headroom; limit {budget}")
        rendered[f"S{k}"] = data
        for difference in compare_user_data(data.decode(errors="surrogateescape"), template, fields):
            for row_name in ("render_user_data", *sorted(difference_rows(difference))):
                found.setdefault(row_name, []).append(f"S{k} {difference['text']}")
    instance_lines = INSTANCE_LINE.findall(log_text)
    if instance_lines != [(instance, str(workers))]:
        found.setdefault("render_instance", []).append(f"render log 'Instance:' lines {instance_lines} (expected "
                                                       f"{instance}, {workers} workers)")
    if template_problem:
        found.setdefault("render_user_data", []).append(template_problem)
    checks.add("render_repositories", not wrong_repos, "; ".join(wrong_repos[:6]) or
               "every shard's repo-lists file holds the plan's repositories in the plan's order",
               f"{paths['dir']}/repo-lists")
    checks.add("render_market", not not_spot, f"not {MARKET}: " + "; ".join(not_spot[:8]) if not_spot else
               f"every 'Shard S<k>:' line of the render log says market={MARKET} (OWNER-ALL-SPOT-2H-PER-REPO-2026-11-05)",
               str(paths["log"]))
    texts = {
        "render_user_data": f"every shard's user data equals the template ({TEMPLATE_FILE}, "
                            f"{'with' if pins_value != 'none' else 'without'} pins) filled with the plan's fields, "
                            "byte for byte but the attempt id (by form) and the stall guard (HEAD's)",
        "render_scan_timeout": f'the scan timeout is the template\'s one line, SCAN_TIMEOUT="{SCAN_TIMEOUT_SECONDS}" '
                               "(OWNER-SCAN-TIMEOUT-14400-2026-11-06)",
        "render_deadline": f"the hard deadline, sleep {minutes * 60}, and the watchdog, sleep {minutes * 60 - 120}, "
                           f"as the template has them (the plan's {minutes} minutes)",
        "render_stall_detector": f"the stall guard's payload is HEAD's {GUARD_FILE}, exported "
                                 f"MG_INSTANCE_MAX_MINUTES=\"{minutes}\", mg_guard as the template has it",
        "render_engine_round": f'ENGINE_REV="{engine}" and ROUND="{round_id}" as the template has them',
        "render_instance": f"the render log's Instance line names {instance} and {workers} workers; "
                           f'WORKERS="{workers}" as the template has it'}
    for check, text in texts.items():
        items = found.get(check, [])
        checks.add(check, not items, "; ".join(items[:6]) + (f" and {len(items) - 6} more" if len(items) > 6 else "")
                   or text, f"{paths['dir']}, {paths['log']}, {TEMPLATE_FILE}")
    counts, writes = PINS_COUNT_LINE.findall(log_text), PINS_WRITE_LINE.findall(log_text)
    if pins_value == "none":
        pins_ok = not counts and not writes
        pins_text = "no pins line in the render log (no pins)"
    else:
        pins_ok = counts == [str(len(pins))] and len(writes) == 1 and writes[0][1] == pins_value and writes[0][0].endswith(
            f"/{round_id}/_repo_pins.txt")
        pins_text = (f"the render log names {len(pins)} clone pins and would write <round>/_repo_pins.txt "
                     f"sha256={pins_value}, the state's value")
    checks.add("render_pins", pins_ok, pins_text if pins_ok else
               f"render log pins lines: {counts} clone pins, writes {writes} (expected " + (
                   "none" if pins_value == "none" else f"{len(pins)} pins and sha256={pins_value}") + ")",
               str(paths["log"]))
    checks.add("render_budget", not over_budget, "; ".join(over_budget[:6]) or
               "every report row names the round and commit and is OK or WARN (inside the user-data limit)",
               str(paths["report"]))
    if not checks.ok:
        return checks, report
    launch = {**({"MG_ONLY_SHARDS": str(args.shard)} if args.shard else {}), **derived}
    if args.track_current_scan:
        launch["MG_TRACK_CURRENT_SCAN"] = "1"
    input_hashes = launch_input_hashes(state, args.step)
    recorded_hashes = {str(ROOT / path): state["launch_code_files"].get(path) for path, _ in LAUNCH_CODE}
    recorded_hashes[str(LAUNCHER)] = state[f"step{args.step}"]["launcher_sha256"]
    recorded_hashes.update(input_hashes)
    names_to_hash = [*recorded_hashes, *(str(ROOT / path) for path in preflight_inputs())]
    manifest_hashes, problems = read_launch_hashes(names_to_hash)
    problems.extend(f"{name} changed since the plan was checked" for name in recorded_hashes
                    if name in manifest_hashes and recorded_hashes[name] != manifest_hashes[name])
    if not checks.add("launch_manifest", not problems, "; ".join(problems) or
                      f"{len(manifest_hashes)} files verified for launch generation {generation}",
                      "the launch code, integration-preflight inputs and copied launch inputs"):
        return checks, report
    published = render_paths(out, round_id, args.shard, generation)
    verified = published["verified"]
    preflight_dir = verified.with_name(verified.name + ".preflight")
    preflight_problems = run_launch_preflights(preflight_dir, round_id, engine)
    if not checks.add("launch_preflights", not preflight_problems, "; ".join(preflight_problems) or
                      "helper identity and integration completeness passed in the launch environment",
                      str(preflight_dir)):
        return checks, report
    verified.mkdir(exist_ok=True)
    for shard, data in rendered.items():
        (verified / f"shard-{shard}.sh").write_bytes(data)
    manifest = verified / "inputs.sha256"
    manifest_data = manifest_bytes(manifest_hashes)
    manifest.write_bytes(manifest_data)
    report.update(launch_input_sha256=input_hashes, launch_manifest=str(manifest))
    what = f"recovery of S{args.shard}" if args.shard else f"step {args.step}"
    describe = launch_logs(out) / f"{round_id}-instances.json"
    report["commands"] = [
        write_command(
            verified / "launch.sh",
            command_text(launch, round_id, f"{what}, launch only on the owner's word",
                         published["launch_log"], head=at, manifest=(manifest, sha256(manifest_data)),
                         recovery=recovery, python_id=python_id),
        ),
        f"aws ec2 describe-instances --region us-east-1 --filters Name=tag:Round,Values={shlex.quote(round_id)} "
        f"--output json > {shlex.quote(str(describe))}   # NOT RUN: read-only, inside the session, minutes after the "
        "launch",
        attribute_loop(out, round_id, describe),
        checker_command("instances", out, "--step", args.step, note="then the instances check (review 3, L5)")]
    log = published["launch_log"]
    entry = {"step": args.step, "round": round_id, "plan_sha256": plan["sha256"], "shard": args.shard, "at": now(),
             "log": str(log), "generation": generation, "manifest": str(manifest.relative_to(out)),
             "files_sha256": manifest_hashes, "launcher_python": json.loads(python_id),
             "recovery_sequence_base": recovery[1] if recovery else None,
             "command_sha256": file_sha(verified / "launch.sh"),
             "previous_log_mtime_ns": log.stat().st_mtime_ns if log.is_file() else None,
             "input_sha256": input_hashes, "user_data_sha256": {shard: sha256(data) for shard, data in rendered.items()}}
    replace_launches(out, state, entry)
    state.setdefault("launches_printed", []).append(entry)
    save_state(out, state)
    return checks, report


SEQUENCE_BASE = re.compile(r'MG_SCAN_SEQUENCE_BASE="([0-9]+)"')
ATTEMPT_LINE = re.compile(r'^A="([^"]*)"$', re.M)


def launched_user_data_problem(launched: str, rendered: str, attempt: str, recovery: bool) -> str:
    """Why an instance's user data is not its shard's rendered file ("" if it
    is): equal but the attempt id (the instance's Attempt tag, by form) and,
    for a recovery's launch, the sequence base the launcher reserves from the
    prior launch's (its rendered base plus a multiple of 2**32, launcher
    :1714-1718)."""
    ids = ATTEMPT_LINE.findall(launched)
    if ids != [attempt] or not weight_generator().ATTEMPT_TIME.fullmatch(attempt):
        return f"its attempt line {ids} is not its Attempt tag {attempt!r} in the <UTC>-<pid> form"
    text = ATTEMPT_LINE.sub('A="<attempt>"', launched)
    want = ATTEMPT_LINE.sub('A="<attempt>"', rendered.removesuffix("\n"))
    bases, rendered_base = SEQUENCE_BASE.findall(text), SEQUENCE_BASE.findall(want)
    if recovery:
        if len(bases) != 1 or len(rendered_base) != 1:
            return "a recovery needs one sequence base"
        moved = int(bases[0]) - int(rendered_base[0])
        if moved <= 0 or moved % 2**32:
            return "a recovery needs a new sequence range from its rendered base"
        text = SEQUENCE_BASE.sub(f'MG_SCAN_SEQUENCE_BASE="{rendered_base[0]}"', text)
    if text == want:
        return ""
    lines, wanted = text.split("\n"), want.split("\n")
    first = next((n for n, (a, b) in enumerate(zip(lines, wanted, strict=False), 1) if a != b),
                 min(len(lines), len(wanted)) + 1)
    got = lines[first - 1] if first <= len(lines) else "<end>"
    detail = f"line {first} differs from the rendered file: {got[:100]!r}"
    changed = [(a, b) for a, b in zip(lines, wanted, strict=False) if a != b]
    if len(lines) == len(wanted) and len(changed) == 1:
        guard = re.compile(r'(.*base64\.b85decode\(")([^"]+)(".*)')
        a, b = (guard.fullmatch(line) for line in changed[0])
        if a and b and (a[1], a[3]) == (b[1], b[3]):
            try:
                trees = [ast.dump(ast.parse(bz2.decompress(base64.b85decode(match[2])).decode()))
                         for match in (a, b)]
            except (ValueError, OSError, SyntaxError) as exc:
                return f"{detail}; invalid guard payload: {exc}"
            if trees[0] == trees[1]:
                detail += "; guard syntax trees match, but payload bytes differ"
    return detail


def logged_launches(state: dict[str, Any], step: str, round_id: str, plan_sha256: str
                    ) -> tuple[list[dict[str, Any]], list[str]]:
    """A printed launch counts once its own log has new output."""
    launched, pending = [], []
    for index, entry in enumerate(state.get("launches_printed", [])):
        if ((entry["step"], entry["round"], entry["plan_sha256"]) != (step, round_id, plan_sha256)
                or entry.get("not_started") or entry.get("replaced_without_log")):
            continue
        path = Path(entry["log"])
        stat = path.stat() if path.is_file() else None
        stamp = stat.st_mtime_ns if stat is not None and stat.st_size else 0
        if stamp <= (entry["previous_log_mtime_ns"] or 0):
            pending.append(f"S{entry['shard']}" if entry["shard"] is not None else "full fleet")
        else:
            text = read_bytes_text(path)
            ids = set(re.findall(r"^ +Launched: (i-\S+) subnet=", text, re.M))
            launched.append({**entry, "index": index, "mtime_ns": stamp, "instance_ids": ids})
    return launched, pending


def receipt_launches(state: dict[str, Any], logged: list[dict[str, Any]],
                     receipts: dict[str, Any]) -> list[dict[str, Any]]:
    """Include the checked launch of a retained receipt even if its log is no longer available."""
    indexes = {entry["index"] for entry in logged} | {receipt["launch"] for receipt in receipts.values()}
    return [state["launches_printed"][index] for index in sorted(indexes)]


def instance_render(out: Path, round_id: str, shard: str, attempt: str, iid: str, user_data: str | None,
                    launches: list[dict[str, Any]], prior: dict[str, Any] | None,
                    hashes: dict[str, str]) -> tuple[int | None, str]:
    """Find the launch whose verified render matches this instance."""
    candidates = [entry for entry in launches if shard in entry["user_data_sha256"] and iid in entry["instance_ids"]
                  and (prior is None or entry["index"] == prior["launch"])]
    if not candidates:
        return None, "no logged launch with a recorded render for this shard has its Launched: line"
    matched, problems = [], []
    for launch in candidates:
        rendered = render_paths(out, round_id, launch["shard"], launch["generation"])["verified"] / f"shard-{shard}.sh"
        data = rendered.read_bytes() if rendered.is_file() else b""
        if launch["input_sha256"] != hashes:
            why = "the recorded launch input hashes differ from the step's verified inputs"
        elif sha256(data) != launch["user_data_sha256"][shard]:
            why = "the saved render is missing or its bytes changed since render passed"
        elif user_data is not None:
            why = launched_user_data_problem(user_data, data.decode(errors="surrogateescape"), attempt,
                                             launch["shard"] is not None
                                             and "recovery_sequence_base" not in launch)
        else:
            why = ""
        if why:
            problems.append(f"{rendered.parent.name}/{rendered.name}: {why}")
        else:
            matched.append(launch["index"])
    if len(matched) == 1:
        return matched[0], ""
    return None, "; ".join(problems) if not matched else "several logged renders match; the launch log must name its ID"


def instances(args: argparse.Namespace) -> tuple[Checks, dict[str, Any]]:
    """Verify and accumulate receipts for the instances in a saved answer."""
    checks = Checks()
    report: dict[str, Any] = {"commands": [], "accepted": [], "notes": []}
    out = args.out.absolute()
    if not check_out_location(checks, out):
        return checks, report
    out = out.resolve()
    state, problem = load_state(out)
    need = ("step1",) if args.step == "1" else ("step1", "between", "step2")
    admitted, checker = follow_on_state(checks, state, problem, out,
                                        {"checker_code_sha256": GIVEN["checker_code_sha256"]}, need)
    if not admitted:
        return checks, report
    assert state is not None
    plan = step_plan(state, args.step)
    round_id = plan["round"]
    if checker:
        check_head(checks, checker["commit"] if args.step == "1" else plan["at"])
        check_clean(checks)
    check_pins_copy(checks, state)
    checks.add("step_list_unchanged", not plan["problem"], plan["problem"] or
               "the step's list or plan hashes as recorded", "the step's list or plan")
    if not checks.ok:
        return checks, report
    launches, pending = logged_launches(state, args.step, round_id, plan["sha256"])
    receipts = instance_receipts(state, args.step, round_id, plan["sha256"])
    check_launch_manifests(checks, out, receipt_launches(state, launches, receipts))
    newest = max(launches, key=lambda entry: entry["mtime_ns"], default=None)
    if pending:
        report["notes"].append(f"printed launches without a new log: {', '.join(pending)}; "
                               "instances uses the launches with new logs")
    path = (args.describe or out / "launch" / f"{round_id}-instances.json").resolve()
    found: list[dict[str, Any]] = []
    try:
        answer = path.read_bytes()
        data = json.loads(answer)
        found = [i for r in data["Reservations"] for i in r["Instances"]]
        problem = ("the answer holds a NextToken: it is one page of several; save it whole (the printed command, "
                   "AWS CLI v2's own pagination)" if "NextToken" in data else "" if found else
                   "no instance in the answer")
    except (OSError, ValueError, KeyError, TypeError) as exc:
        answer = b""
        problem = f"{path}: {exc}"
    if not problem:
        invalid_ids = [i.get("InstanceId") for i in found
                       if not isinstance(i.get("InstanceId"), str) or not INSTANCE_ID.fullmatch(i["InstanceId"])]
        if invalid_ids:
            problem = f"invalid instance ID in the saved answer: {invalid_ids[:4]}"
    if not problem:
        if newest is None:
            problem = f"no new launch log for any of step {args.step}'s printed launches"
        elif path.stat().st_mtime_ns < newest["mtime_ns"]:
            problem = (f"{path} is older than the newest launch log ({newest['log']}): "
                       "save the answer again after the launch")
    command = (f"aws ec2 describe-instances --region us-east-1 --filters Name=tag:Round,Values={shlex.quote(round_id)} "
               f"--output json > {shlex.quote(str(path))}   # NOT RUN: read-only, inside the session")
    if not checks.add("instances_file", not problem, problem or f"{len(found)} instances in {path}, saved after the "
                      "newest launch log, one page", str(path)):
        report["notes"].append(f"save the read-only answer first: {command}")
        return checks, report
    tags = [{t["Key"]: t["Value"] for t in i.get("Tags", [])} for i in found]
    live = [(i, t) for i, t in zip(found, tags, strict=True)
            if i.get("State", {}).get("Name") not in ("terminated", "shutting-down")]
    planned = {f"S{k}" for k, _ in plan["shards"]}
    attempts = {(item["shard"], item["attempt"]): iid for iid, item in receipts.items()}
    historical_ids = state["instance_receipts"].get(args.step, {}).keys() - receipts.keys()
    live_shards = [t.get("Shard", "") for _, t in live]
    missing_shards = sorted(planned - {t.get("Shard", "") for t in tags}, key=lambda name: int(name[1:]))
    repeated = sorted({name for name in live_shards if name and live_shards.count(name) > 1})
    count_problems = [f"more than one live instance for {repeated}"] if repeated else []
    seen_ids: set[str] = set()
    for instance, t in zip(found, tags, strict=True):
        iid, shard, attempt = instance["InstanceId"], t.get("Shard", ""), t.get("Attempt", "")
        previous = attempts.setdefault((shard, attempt), iid)
        if iid in seen_ids:
            count_problems.append(f"{iid} appears more than once in the answer")
        if previous != iid:
            count_problems.append(f"{shard} attempt {attempt}: already recorded under instance {previous}, saw {iid}")
        if iid in receipts and (shard, attempt) != (receipts[iid]["shard"], receipts[iid]["attempt"]):
            count_problems.append(f"{iid} no longer names its recorded shard and attempt")
        if iid in historical_ids:
            count_problems.append(f"{iid} already has a receipt for a different plan or a withdrawn launch")
        if shard not in planned:
            count_problems.append(f"{iid} outside the plan: {shard or 'without a Shard tag'}")
        seen_ids.add(iid)
    checks.add("instances_count", not count_problems,
               "; ".join(count_problems) or f"{len(live)} live instances, {len(found) - len(live)} already ending or ended",
               str(path))
    for shard in missing_shards:
        checks.add("instance_not_listed", True, f"{shard}: no instance in the saved answer", str(path))
    if missing_shards:
        report["notes"].append(f"no instance listed for {', '.join(missing_shards)}: use the monitoring pointer "
                               "with the launched shards; run after once the fleet has ended")
    not_spot = [f"{i['InstanceId']} {i.get('InstanceLifecycle') or 'on-demand'}" for i in found
                if i.get("InstanceLifecycle") != MARKET]
    checks.add("instances_market", not not_spot, f"not {MARKET}: {not_spot[:8]}" if not_spot else
               f"every instance's InstanceLifecycle is {MARKET} (OWNER-ALL-SPOT-2H-PER-REPO-2026-11-05)", str(path))
    instance_type = launch_expectations().get("preview", {}).get("instance_type", {}).get("value")
    other_type = [f"{i['InstanceId']} {i.get('InstanceType')}" for i in found if i.get("InstanceType") != instance_type]
    checks.add("instances_type", not other_type, f"not {instance_type}: {other_type[:8]}" if other_type else
               f"every instance is {instance_type}", str(path))
    untagged = [f"{i['InstanceId']} {t}" for i, t in zip(found, tags, strict=True)
                if t.get("Round") != round_id or not re.fullmatch(r"S[1-9][0-9]*", t.get("Shard", "")) or
                t.get("Shard") not in planned or not weight_generator().ATTEMPT_TIME.fullmatch(t.get("Attempt", ""))]
    checks.add("instances_tags", not untagged, f"tags not this round's, a planned shard's and an attempt's: "
               f"{untagged[:4]}" if untagged else f"every instance is tagged Round={round_id}, a planned Shard and an "
               "Attempt", str(path))
    wrong_data: list[str] = []
    wrong_stop: list[str] = []
    missing = False
    fresh = {}
    hashes = launch_input_hashes(state, args.step)
    checked_at, answer_sha256 = now(), sha256(answer)
    for i, t in zip(found, tags, strict=True):
        shard, attempt, iid = t.get("Shard", ""), t.get("Attempt", ""), i["InstanceId"]
        if shard not in planned:
            continue
        data_path, stop_path = attribute_paths(out, round_id, iid)
        encoded, data_missing, data_wrong = saved_attribute(data_path, iid, "UserData")
        behaviour, stop_missing, stop_wrong = saved_attribute(stop_path, iid, "InstanceInitiatedShutdownBehavior")
        unavailable = [problem for problem in (data_missing, stop_missing) if problem]
        if unavailable:
            missing = True
            checks.add("instance_attributes_missing", True, f"{iid} ({shard}): " + "; ".join(unavailable),
                       f"{data_path}, {stop_path}")
        launched = None
        if encoded is not None:
            try:
                launched = base64.b64decode(encoded, validate=True).decode()
            except ValueError as exc:
                data_wrong = f"{data_path}: invalid Base64 or user data text: {exc}"
        prior = receipts.get(iid)
        launch, why = instance_render(out, round_id, shard, attempt, iid, launched, launches, prior, hashes)
        wrong_data.extend(f"{iid} ({shard}): {problem}" for problem in (data_wrong, why) if problem)
        if stop_wrong or (behaviour is not None and behaviour != "terminate"):
            wrong_stop.append(f"{iid} ({shard}) {stop_wrong or behaviour}")
        if prior is not None and i.get("ImageId") != prior["image"]:
            wrong_data.append(f"{iid} ({shard}): the image differs from its receipt")
        if launched is None or behaviour is None or launch is None:
            continue
        identity = {"step": args.step, "round": round_id, "plan_sha256": plan["sha256"], "shard": shard,
                    "attempt": attempt, "instance_id": iid, "launch": launch, "user_data_sha256": sha256(launched.encode()),
                    "image": i.get("ImageId")}
        if prior is not None and any(prior[key] != value for key, value in identity.items()):
            wrong_data.append(f"{iid} ({shard}): the instance differs from its receipt")
        fresh[iid] = {**identity, "checked_at": checked_at, "file": str(path), "answer_sha256": answer_sha256}
    loop = attribute_loop(out, round_id, path)
    checks.add("instances_user_data", not wrong_data, "; ".join(wrong_data[:4]) or
        "each saved user data attribute matches its recorded launch render and any earlier receipt",
        f"{out / 'launch'}/<round>-<id>-userData.json, the rendered files")
    checks.add("instances_shutdown", not wrong_stop, (
        f"not terminate on shutdown: {wrong_stop[:6]}" if wrong_stop else
        "each saved shutdown attribute says terminate (instanceInitiatedShutdownBehavior)"),
        f"{out / 'launch'}/<round>-<id>-shutdown.json")
    if missing:
        report["notes"].append(f"save each instance's attributes first (read-only): {loop}")
    images = sorted({str(i.get("ImageId")) for i in found})
    report.update({"images": images, "instances": len(found), "live": len(live)})
    if checks.ok:
        kept = state.setdefault("instance_receipts", {}).setdefault(args.step, {})
        for iid, receipt in fresh.items():
            kept.setdefault(iid, receipt)
        save_state(out, state)
    return checks, report


def digest_report() -> dict[str, Any]:
    """The launch code's and the checker's digests, each with its files."""
    launch_total, launch_rows, launch_missing = launch_code_digest()
    checker_total, checker_rows, checker_missing = code_digest(CHECKER_CODE)
    why = dict(LAUNCH_CODE)
    return {"launch_code_sha256": launch_total, "launch_code_files": [
        {"path": p, "sha256": d, "why": why[p]} for p, d in launch_rows], "launch_code_missing": launch_missing,
        "checker_code_sha256": checker_total, "checker_code_files": [{"path": p, "sha256": d} for p, d in checker_rows],
        "checker_code_missing": checker_missing}


# ── the command ──────────────────────────────────────────────────────────────

def digest_main(args: argparse.Namespace) -> int:
    """`digest`: both digests with each file's, and the plain shasum lines of
    the checker's files (a checker cannot vouch for itself: the reviewer runs
    the printed shasum command and compares); --write-template makes the
    render template."""
    if args.write_template:
        with tempfile.TemporaryDirectory(prefix="round-template-") as work:
            template, problems = make_template(Path(work))
        for item in problems[:12]:
            print(f"TEMPLATE {item}", file=sys.stderr)
        if problems or not template["variants"]:
            print(f"TEMPLATE refused: {len(problems)} differences; nothing written", file=sys.stderr)
            return 2
        args.write_template.write_text(json.dumps(template, indent=1) + "\n")
        print(f"TEMPLATE written to {args.write_template}: {template['generated_from']['shards_compared']} rendered "
              "shards equal it")
    result = digest_report()
    if args.json:
        args.json.write_text(json.dumps(result, indent=2) + "\n")
    print(f"LAUNCH_CODE_SHA256 {result['launch_code_sha256'] or 'unavailable'}")
    for row in result["launch_code_files"]:
        print(f"  {row['sha256']}  {row['path']}  ({row['why']})")
    print(f"CHECKER_CODE_SHA256 {result['checker_code_sha256'] or 'unavailable'}")
    for row in result["checker_code_files"]:
        print(f"  {row['sha256']}  {row['path']}")
    print("A checker cannot vouch for itself. From the checkout's root, `shasum -a 256` prints these lines for the "
          "checker's files, and piping them into `shasum -a 256` gives CHECKER_CODE_SHA256:")
    print(f"  cd {shlex.quote(str(ROOT))} && shasum -a 256 {' '.join(CHECKER_CODE)} | shasum -a 256")
    for row in result["checker_code_files"]:
        print(f"SHASUM {row['sha256']}  {row['path']}")
    missing = result["launch_code_missing"] + result["checker_code_missing"]
    for path in missing:
        print(f"MISSING {path}", file=sys.stderr)
    return 2 if missing else 0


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
    one.add_argument("--round", type=Path, action="append", help="a round-1057 folder (repeat)")
    one.add_argument("--attempt", type=Path, help="the earlier full-round attempt's folder")
    one.add_argument("--box-timing", type=Path, action="append", help="a box TIMING.tsv (repeat, oldest first)")
    one.add_argument("--fleet-audit", type=Path, help="reviewed fleet audit with historical times, pins and scope")
    one.add_argument("--fleet-audit-sha256", help="the fleet audit's reviewed SHA-256")
    one.add_argument("--source-address-census", type=Path, help="canonical address census for a fleet audit with source transports")
    one.add_argument("--source-stores", type=Path,
                     help="verify transport offline using a JSON object of donor-url@commit to absolute bare store paths")
    one.add_argument("--step1-list", type=Path,
                     help="an operator's list to compare with the regenerated list before keeping a launch copy")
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
    three.add_argument("--round2", required=True,
                       help="step 2's round id, selectable before R exists. Must hold the first nine characters "
                       "of the commit both steps scan, differ from step 1's round id, and fit the user-data budget "
                       "in the launcher's render")
    three.add_argument("--commit")
    three.add_argument("--round1")
    four = sub.add_parser("after", help="after a step's round is synced")
    four.add_argument("--step", required=True, choices=("1", "2"))
    four.add_argument("--round-folder", type=Path, help="default: <checkout>/Reports/scans/<the step's round id>")
    for each in (two, four):
        each.add_argument("--accept-unconfirmed-shard", nargs=2, action="append", default=[],
                          metavar=("SHARD", "REASON"),
                          help="accept a missing instance receipt for SHARD (S<k>) on the owner's recorded decision")
    two.add_argument("--exclude-shard", nargs=2, action="append", default=[], metavar=("SHARD", "REASON"),
                     help="leave step-1 shard SHARD (S<k>) out, on the owner's decision (REASON, required): its "
                          "repository keeps its earlier weight and flags; recorded, and named in step 2's block")
    five = sub.add_parser("render", help="after the printed render line ran: read the render, print the launch")
    five.add_argument("--step", required=True, choices=("1", "2"))
    five.add_argument("--shard", type=int, help="a recovery's shard (its render was printed by between or after)")
    five.add_argument("--recover-from", nargs=2, metavar=("ATTEMPT", "NEXT_SEQUENCE"),
                      help="previous attempt and next sequence from the printed recovery command")
    five.add_argument("--track-current-scan", action="store_true",
                      help="have the generated launch publish the monitoring pointer using the shards it starts "
                           "(every printed render check passes it)")
    six = sub.add_parser("instances", help="after a launch: read the saved read-only describe-instances answer")
    six.add_argument("--step", required=True, choices=("1", "2"))
    six.add_argument("--describe", type=Path, help="default: <out>/launch/<round>-instances.json")
    extra = sub.add_parser("supplement", help="check and render a fresh same-source subset offline")
    extra.add_argument("--step", required=True, choices=("1", "2"), help="the original step")
    extra.add_argument("--round-folder", type=Path, required=True, help="original synced round folder")
    extra.add_argument("--supplement-round", required=True, help="fresh round id for the same engine")
    extra.add_argument("--supplement-out", type=Path,
                       help="supplement outputs (default: a sibling named <out>-supplements)")
    extra.add_argument("--scope", required=True, choices=("missing-scans", "held-reports"))
    extra.add_argument("--repo-list", type=Path, required=True, help="ordered URLs selected for the new round")
    extra.add_argument("--exclusions", type=Path, help=f"owner's {SUPPLEMENT_EXCLUSIONS_SCHEMA} file")
    extra.add_argument("--exclusions-sha256", help="SHA-256 of the exclusion file as reviewed by the owner")
    digest = sub.add_parser("digest", help="print the launch code's and the checker's SHA-256, with their files")
    digest.add_argument("--json", type=Path, help="write the digests here too")
    digest.add_argument("--write-template", type=Path, metavar="FILE",
                        help=f"make the render template from the launcher's own validate-only renders at HEAD and "
                             f"write it to FILE (the tracked one is {TEMPLATE_FILE}); refused unless every rendered "
                             "shard equals it")
    one.add_argument("--repo-pins", type=Path, metavar="FILE",
                     help="the repository pins file (MG_REPO_PINS_FILE) the owner decided on; with --repo-pins-sha256")
    one.add_argument("--repo-pins-sha256", metavar="HEX", help="the pins file's SHA-256 as recorded in the monitor")
    one.add_argument("--no-repo-pins", metavar="REASON",
                     help="the owner's recorded decision to launch without pins (REASON as in the monitor)")
    for each in (one, three, five, extra):
        each.add_argument("--launch-code-sha256", required=True, metavar="HEX",
                          help="the launch code's SHA-256 recorded in the campaign monitor from the reviewed commit "
                               "(`digest` there); never read from the checkout")
    for each in (one, two, three):
        each.add_argument("--launch-not-started", metavar="REASON",
                          help="the launch this --out printed did not happen (REASON, recorded): allows the rerun "
                               "that replaces what it would read")
    for each in (one, two, three, four, five, six, extra):
        each.add_argument("--out", type=Path, required=True,
                          help="the output folder (state, scratch, reports, launch logs); outside the checkout and "
                               "temporary folders")
        each.add_argument("--checker-code-sha256", required=True, metavar="HEX",
                          help="the checker's SHA-256 recorded in the campaign monitor from the reviewed commit "
                          "(`digest` there); checked before running the requested runbook subcommand")
        each.add_argument("--json", type=Path, help="write the report here too")
    args = parser.parse_args()
    if args.subcommand == "digest":
        return digest_main(args)
    if args.subcommand == "supplement" and (
        (args.exclusions is None) != (args.exclusions_sha256 is None)
        or (args.exclusions_sha256 is not None and not HEX64.fullmatch(args.exclusions_sha256))
    ):
        parser.error("--exclusions and its reviewed 64-hex --exclusions-sha256 go together")
    if args.subcommand == "step1":
        historical = (args.round, args.attempt, args.box_timing)
        if (args.source_address_census and not args.fleet_audit
                or args.source_stores and not args.source_address_census):
            parser.error("--source-address-census needs --fleet-audit and --source-stores needs --source-address-census")
        if args.fleet_audit:
            if any(historical) or args.repo_pins is None or not HEX64.fullmatch(args.fleet_audit_sha256 or ""):
                parser.error("--fleet-audit needs its reviewed --fleet-audit-sha256 and --repo-pins, "
                             "without --round, --attempt or --box-timing")
        elif args.fleet_audit_sha256 is not None or not all(historical):
            parser.error("step1 needs --round, --attempt and --box-timing, or a reviewed --fleet-audit")
    if args.subcommand == "step1" and (args.no_repo_pins is None) == (args.repo_pins is None):
        parser.error("step1 needs exactly one of --repo-pins FILE (with --repo-pins-sha256) or --no-repo-pins REASON")
    if args.subcommand == "step1" and (args.repo_pins is None) != (args.repo_pins_sha256 is None):
        parser.error("--repo-pins and --repo-pins-sha256 go together")
    if getattr(args, "no_repo_pins", None) is not None and not args.no_repo_pins.strip():
        parser.error("--no-repo-pins needs a non-empty REASON")
    for options in (getattr(args, "accept_over_limit", []), getattr(args, "acknowledge_excess", []),
                    getattr(args, "exclude_shard", [])):
        repos = [repo for repo, _ in options]
        if len(set(repos)) != len(repos) or any(not reason.strip() for _, reason in options):
            parser.error("each REPO once, with a non-empty REASON")
    if getattr(args, "launch_not_started", None) is not None and not args.launch_not_started.strip():
        parser.error("--launch-not-started needs a non-empty REASON")
    unconfirmed_options = getattr(args, "accept_unconfirmed_shard", [])
    names = [shard for shard, _ in unconfirmed_options]
    if len(set(names)) != len(names) or any(not re.fullmatch(r"S[1-9][0-9]*", name) or not reason.strip()
                                            for name, reason in unconfirmed_options):
        parser.error("--accept-unconfirmed-shard needs each SHARD (S<k>) once with a non-empty REASON")
    return run_checked(args)


def run_checked(args: argparse.Namespace) -> int:
    """Serialize checker operations on one output directory, including publishing reports."""
    GIVEN["checker_code_sha256"] = args.checker_code_sha256
    first = Checks()
    empty: dict[str, Any] = {"commands": [], "accepted": [], "notes": []}
    out = args.out.absolute()
    if args.subcommand == "supplement":
        if (not check_round_id(first, "supplement_round", args.supplement_round)
                or not check_supplement_output_paths(first, args, out)
                or not check_out_location(first, args.supplement_out)):
            return print_result(args, first, empty, write_outputs=False)
    if not check_checker_code(first, args.checker_code_sha256):
        return print_result(args, first, empty)
    location = Checks()
    if not check_out_location(location, out):
        location.items[:0] = first.items
        return print_result(args, location, empty)
    out = out.resolve()
    if args.subcommand != "step1" and not out.is_dir():
        same_values(location, None, "", out, {}, ())
        location.items[:0] = first.items
        return print_result(args, location, empty)
    try:
        out.mkdir(parents=True, exist_ok=True)
        fd = os.open(out, os.O_RDONLY | os.O_DIRECTORY)
    except OSError as exc:
        location.add("output_folders", False, f"{out}: {exc}", "the file system")
        location.items[:0] = first.items
        return print_result(args, location, empty)
    try:
        fcntl.flock(fd, fcntl.LOCK_EX)
        checks, report = {"step1": step1, "between": between, "step2": step2, "after": after, "render": render,
                          "instances": instances, "supplement": supplement}[args.subcommand](args)
        checks.items[:0] = first.items
        return print_result(args, checks, report)
    finally:
        os.close(fd)


def print_result(args: argparse.Namespace, checks: Checks, report: dict[str, Any], *, write_outputs: bool = True) -> int:
    # Review 1 M2, review 2 C4: on a failure no command and no acceptance
    # reaches the text or the JSON report.
    commands, accepted = report.pop("commands"), report.pop("accepted")
    unconfirmed = report.pop("accepted_unconfirmed_shards", [])
    if not checks.ok:
        commands, accepted, unconfirmed = [], [], []
    elif args.subcommand in ("after", "between"):
        for item in checks.items:
            if item["check"] == "instances_recorded":
                item["detail"] += f", {len(unconfirmed)} accepted by owner"
    notes = report.pop("notes")
    out = args.out.absolute()
    result = {"schema_version": REPORT_SCHEMA, "subcommand": args.subcommand, "ok": checks.ok, "checkout": str(ROOT),
              "head": git("rev-parse", "HEAD").stdout.strip(), "python": sys.executable,
              "state_file": str(state_path(out)), "checks": checks.items, "report": report,
              "accepted_over_limit": accepted, "accepted_unconfirmed_shards": unconfirmed,
              "notes": notes, "commands_not_run": commands}
    text = json.dumps(result, indent=2) + "\n"
    if write_outputs:
        destination = args.supplement_out if args.subcommand == "supplement" else out
        if destination.is_dir() and checks.passed("out_location"):
            (destination / f"check_{args.subcommand}.json").write_text(text)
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
        elif isinstance(value, str):
            print(f"REPORT {key}: {value}")
        else:
            print(f"REPORT {key}: {json.dumps(value)}")
    for line in report.get("summary", []):
        print(f"REPORT generator {line}")
    for note in notes:
        print(f"NOTE {note}")
    passed = sum(i["result"] == "pass" for i in checks.items)
    if not checks.ok:
        print(f"FAIL {args.subcommand}: {passed} of {len(checks.items)} checks passed; state {state_path(out)}")
        for item in checks.items:
            if item["result"] != "pass":
                print(f"{item['result'].upper()} {item['check']}: {item['detail']}")
        recovery = [line for line in report.get("recovery", []) if " ; THEN bash " in line]
        print("NOTHING MAY BE LAUNCHED on this result" + (
            f" except the {len(recovery)} REPORT recovery render line(s) above (no AWS; only `render --shard` "
            "prints a recovery's launch, on the owner's word)" if recovery
            else "") + f": the {args.subcommand} commands are withheld until every check passes.")
        for item in checks.failed():
            print(f"FAIL {item['check']}: {item['detail']}", file=sys.stderr)
        return 2
    for item in accepted:
        print(f"ACCEPTED over the plan limit: {item['repo']} planned {item['uncapped_seconds']} s (weight "
              f"{item['weight_seconds']} s, {item['time_class']}): {item['reason']} (recorded {item['accepted_at']})")
    for item in unconfirmed:
        print(f"ACCEPTED missing receipt: {item['shard']} attempt {item['attempt']}: {item['reason']} "
              f"(recorded {item['accepted_at']})")
    for line in commands:
        print(f"COMMAND {line}")
    print(f"PASS {args.subcommand}: {passed} of {len(checks.items)} checks passed; state {state_path(out)}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
