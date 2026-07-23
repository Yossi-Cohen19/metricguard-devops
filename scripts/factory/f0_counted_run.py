#!/usr/bin/env python3
"""F0 COUNTED full-surface Cython build runner (Pre-Launch Final, Phase 3).

Compiles the FULL locked compile surface — every tracked ``.py`` under
``metricguard/`` at a pinned SHA (150 files per
``Reports/audits/pre_launch_final/factory/census_20260720/COMPILE_SURFACE_CENSUS.json``)
— under Cython 3.1.8 with ``Py_LIMITED_API=0x030B0000`` (abi3), once per
target interpreter (3.11 / 3.12 / 3.13), then runs the Limited-API/abi3
audit, cross-interpreter import smoke, compiled breakpoint tests, the
compiled-fixture scan hook, and the fail-closed hazard census. Emits a
single ``F0_COUNTED_REPORT.json`` + ``.md`` with an explicit GO / NO-GO
verdict line. ANY failure anywhere → NO-GO with the exact failure list.

Counted-run discipline
======================
- Operates ONLY in an isolated scratch git worktree pinned to ``--sha``
  (created with ``git worktree add --detach`` if absent). It refuses to run
  on the main checkout, requires ``git status --porcelain`` to be EMPTY
  before AND after the run, and applies zero source edits (all build
  products live under ``--workdir``, outside the worktree).
- The full-surface manifest is derived at the worktree from
  ``git ls-files -- metricguard`` (never a hardcoded list) and records the
  per-module source sha256 — the resume key.
- Resumable: a module is skipped ("cached") when its recorded source
  sha256 + build signature match and the built ``.so`` still exists.
- Fail-closed: per-module failures are recorded and the run continues;
  the final verdict is NO-GO if anything failed. Partial runs
  (``--only-version`` / ``--modules``) can never produce GO — they report
  PARTIAL at best.

Design decision — per-version cythonize (DOCUMENTED CHOICE)
===========================================================
The Cython FAQ ("What Python versions does Cython support?",
``docs/src/userguide/faq.md``) states: "The generated C code is portable
across supported Python versions." — i.e. one generated ``.c`` (from
pinned Cython 3.1.8) may legitimately be compiled against 3.11, 3.12 and
3.13 headers; the Limited API guide (``docs/src/userguide/limited_api.md``,
support landed in Cython 3.1) exists precisely to let "a single
compilation" serve a range of versions. This runner nevertheless
REGENERATES the C per interpreter by default, because:

1. Counted evidence chains must be self-contained per version — each
   version's ``.c`` sha256 is recorded independently.
2. The FAQ sentence covers target-version portability of the C, not a
   formal guarantee that codegen output is independent of the interpreter
   HOSTING Cython; per-version regeneration excludes that variable by
   construction.
3. cythonize cost is noise next to clang: the rehearsal's cli.py 53.6 min
   was ~99% a single clang ``-O3`` TU (see
   ``evidence_20260720_fable_f0_rehearsal/REHEARSAL_REPORT.md`` §5b).

``--reuse-c`` opts into single-generation reuse (copies the first built
version's C tree into later versions; cythonize's own up-to-date check then
skips regeneration). The report's cross-version C-sha256 comparison is the
empirical evidence for enabling it in later reruns.

Build parameters (mirrors the pinned ``setup_f0.py`` harness)
=============================================================
``Options.docstrings = False`` (module-level toggle — Cython 3.1.8 rejects
it as a directive), ``compiler_directives={"emit_code_comments": False}``,
``language_level=3``, ``py_limited_api=True`` +
``define_macros=[("Py_LIMITED_API", "0x030B0000")]`` → ``.abi3.so``.
C compiles run in a worker pool capped at ``--jobs`` (default 3): rehearsal
clang child peaks were 4.5 GB (cli) / 5.8 GB (fp_proof_layer), so on the
24 GB M4 at most ~3 heavy TUs fit concurrently.

Usage (see the RUNBOOK for the counted launch)::

    python scripts/factory/f0_counted_run.py \
        --sha <LOCKED_SHA> \
        --worktree /path/to/scratch/f0-counted-wt \
        --evidence-dir Reports/audits/pre_launch_final/phase3_execution/evidence_20260720_fable_f0_counted \
        [--estimate-only] [--only-version 3.12] [--modules metricguard.cli]

This is a proof/evidence harness — never wired into packaging
(P6-SEC-010: ``MANIFEST.in`` prunes ``tests/``; nothing here ships).

v1.1.0 harness-defect fixes (2026-07-20, post-v1 counted run)
=============================================================
1. IMPORT-SMOKE SHADOWING: v1 pip-installed the WORKTREE PACKAGE into each
   smoke venv (for its deps), so ``site-packages/metricguard/*.py`` shadowed
   the compiled lib — and the smoke driver never put the lib on ``sys.path``
   at all. All 147 modules "failed" with "resolved outside compiled lib or
   not a .so". Now: deps-only install (from pyproject ``[project.
   dependencies]``; fallback install-then-``pip uninstall -y metricguard``),
   an absence probe in the venv, lib at ``sys.path[0]`` in the smoke driver,
   and a find_spec origin probe that fails the run with a DISTINCT
   ``SMOKE-HARNESS`` / ``TOOLCHAIN-HARNESS`` class instead of 147
   per-module artifact failures.
2. ABI3AUDIT BARE-SO CONTEXT: a bare ``.so`` carries no wheel tag, so
   abi3audit assumed the OLDEST abi3 spec (3.2) and reported every
   cp311-level stable-ABI member as a "version mismatch" (rc=1, 0 actual
   violations). Now: ``--assume-minimum-abi3 3.11`` when the installed
   abi3audit supports it (probed via ``--help``), else a minimal
   ``cp311-abi3``-tagged temp wheel is audited. Real violations still fail.
3. ``--estimate-only`` is now fully read-only (manifest from git plumbing;
   no worktree/workdir/evidence writes) and ``--resume`` asserts prior
   matching build state (see the flag's help for exactly what re-runs).

v1.2.0 compile-policy exclusions (2026-07-20, DEC-F0-001, post-v2 counted run)
==============================================================================
``--compile-policy <json>`` loads ``factory/compile_policy.json`` (schema:
``{version, date, decision_ref, predicates: [{id, derivation,
resolved_modules}]}``). Modules named by any predicate are EXCLUDED from
cythonize/compile and ship INTERPRETED: the runner records them as status
``interpreted-by-policy`` (never a failure), removes any stale compiled
``.so`` for them from each version's lib tree (a leftover ``.so`` would
shadow the ``.py`` — extension suffixes outrank source in FileFinder), and
copies the pinned worktree SOURCE ``.py`` in instead (sha256-verified against
the manifest). Import smoke accepts a policy-listed module resolving to that
``.py`` under the lib; everything else must still be a compiled ``.so``.
A policy-complete build CAN reach GO.

Cache interaction (deliberate): the policy sha256 joins the report and each
excluded module's records — it does NOT join ``_build_signature``, so the
compiled modules' cache keys are untouched (excluding N modules never
invalidates the other cached builds). Revocation self-heals: drop the policy
(or a module from it) and the module's ``.so`` is absent from lib, so the
cache check rebuilds it.

Motivating defect (v2, proven): compiled ``metricguard/models/finding.py``
fails pydantic 2.13 class construction — ``PydanticUserError: A non-annotated
attribute was detected: model_post_init = <cyfunction ...>`` (pydantic's
``inspect_namespace`` exempts only plain ``types.FunctionType``); the package
``__init__`` imports it transitively, so ALL 148 smoke imports and the
breakpoints (rc 5) cascaded from this ONE defect. Derivation sweep:
``scripts/factory/f0_pydantic_module_sweep.py``.

``--postflight-only`` skips the build pool entirely (every selected
non-excluded module must already be cached — anything else is recorded as a
failure) and re-runs only materialization, audits, smoke, breakpoints, the
fixture hook, the hazard census and the report.
"""

from __future__ import annotations

import argparse
import hashlib
import json
import os
import platform
import re
import shutil
import stat
import subprocess
import sys
import tempfile
import threading
import time
import tomllib
from concurrent.futures import ThreadPoolExecutor, as_completed
from datetime import UTC, datetime
from pathlib import Path
from typing import Any, NoReturn

try:
    from scripts.factory.artifact_input_lock import (
        SCHEMA_VERSION as ARTIFACT_INPUT_LOCK_SCHEMA_VERSION,
    )
except ImportError:  # Direct execution with scripts/factory on sys.path.
    from artifact_input_lock import (  # type: ignore[import-not-found]
        SCHEMA_VERSION as ARTIFACT_INPUT_LOCK_SCHEMA_VERSION,
    )

RUNNER_VERSION = (
    "f0-counted-runner/1.6.0 "
    "(replica-specific builder provenance + post-lock binding 2026-07-22)"
)

PY_LIMITED_API_HEX = "0x030B0000"  # CPython 3.11 stable-ABI floor
_LIM = int(PY_LIMITED_API_HEX, 16)
LIMITED_API_DOTTED = f"{(_LIM >> 24) & 0xFF}.{(_LIM >> 16) & 0xFF}"  # "3.11"
LIMITED_API_CP_TAG = f"cp{(_LIM >> 24) & 0xFF}{(_LIM >> 16) & 0xFF}"  # "cp311"

DEFAULT_INTERPRETERS: dict[str, str] = {
    "3.11": "/opt/homebrew/bin/python3.11",
    "3.12": "/Users/yossi/MetricGuard/.venv/bin/python3.12",
    "3.13": "/opt/homebrew/bin/python3.13",
}
ALL_VERSIONS = ("3.11", "3.12", "3.13")
_SHA256_RE = re.compile(r"^[0-9a-f]{64}$")
_COMMIT_RE = re.compile(r"^[0-9a-f]{40}$")
_ARTIFACT_FAMILY_PREFIX = "mgaf-v1:"
_MAX_ARTIFACT_INPUT_LOCK_BYTES = 16 * 1024 * 1024
POST_LOCK_F0_OUTPUT_RECORD = "POST_LOCK_F0_PRODUCTION_OUTPUT"
POST_LOCK_F0_OUTPUT_SCHEMA_VERSION = 1
_FACTORY_REPO_ROOT = Path(__file__).resolve().parents[2]
_PRODUCTION_TARGETS = (
    "wheel-manylinux_2_28_x86_64",
    "wheel-manylinux_2_28_aarch64",
    "wheel-macosx_14_0_arm64",
    "wheel-macosx_15_0_x86_64",
    "oci-linux-amd64",
    "oci-linux-arm64",
)
_SAFE_INVOCATION_RE = re.compile(r"^[A-Za-z0-9][A-Za-z0-9._+-]{0,199}$")
_SAFE_BUILDER_ID_RE = re.compile(r"^[A-Za-z0-9][A-Za-z0-9._+-]{0,199}$")

# Fallback pins if the worktree lacks factory/f0-toolchain-requirements.txt
# (kept in lockstep with that file; re-verified 2026-07-20 on locked main).
TOOLCHAIN_PINS = ("cython==3.1.8", "setuptools==82.0.1", "wheel==0.46.3")

# --------------------------------------------------------------------------- #
# Cost model — rehearsal-measured walls (REHEARSAL_REPORT.md §5, M4 10c/24GB).
# signal_classifier failed cythonize in the rehearsal (ET-002 target), so its
# cost is a CLI arg (--est-signal-classifier-min, TBD until first success).
# --------------------------------------------------------------------------- #
KNOWN_COST_SEC: dict[str, float] = {
    "metricguard.cli": 3218.0,  # 53.6 min — pathological single clang -O3 TU
    "metricguard.ux.fp_proof_layer": 290.0,  # parallel replicate
    "metricguard.scanners.deep_scan.python_dfa": 40.0,
    "metricguard.scanners.go_scanner": 11.1,
}
SIGNAL_CLASSIFIER_MODULE = "metricguard.ux.signal_classifier"
MIN_MODULE_SEC = 2.0

# Stable-ABI members with a private-looking `_Py` prefix (present in CPython's
# Misc/stable_abi.toml) — the symbol-scan fallback must not flag these.
STABLE_ABI_PRIVATE_ALLOW = frozenset(
    {
        "_Py_Dealloc",
        "_Py_NoneStruct",
        "_Py_TrueStruct",
        "_Py_FalseStruct",
        "_Py_EllipsisObject",
        "_Py_NotImplementedStruct",
        "_PyObject_New",
        "_PyObject_NewVar",
        "_PyObject_GC_New",
        "_PyObject_GC_NewVar",
        "_PyObject_GC_Resize",
        "_PyArg_Parse_SizeT",
        "_PyArg_ParseTuple_SizeT",
        "_PyArg_ParseTupleAndKeywords_SizeT",
        "_PyArg_VaParse_SizeT",
        "_PyArg_VaParseTupleAndKeywords_SizeT",
        "_Py_BuildValue_SizeT",
        "_Py_VaBuildValue_SizeT",
    }
)

# --------------------------------------------------------------------------- #
# Embedded subprocess drivers (written to <workdir>/drivers/ at runtime so the
# worktree receives ZERO new files). Stdlib + Cython/setuptools only.
# --------------------------------------------------------------------------- #
BUILD_DRIVER_SRC = '''\
"""Per-module F0 counted build driver (generated by f0_counted_run.py).

cwd MUST be the pinned worktree; --source is worktree-relative so
cythonize(build_dir=...) mirrors the package layout under --c-dir. All
outputs (C, .so, temp objects, JSON) land OUTSIDE the worktree.
"""
import argparse
import hashlib
import json
import resource
import sys
import time
import traceback
from pathlib import Path


def _sha256(path):
    h = hashlib.sha256()
    with open(path, "rb") as fh:
        for chunk in iter(lambda: fh.read(1 << 20), b""):
            h.update(chunk)
    return h.hexdigest()


def _rss_mb(raw):
    if sys.platform == "darwin":
        return raw / (1024.0 * 1024.0)
    return raw / 1024.0


def main():
    p = argparse.ArgumentParser()
    p.add_argument("--name", required=True)
    p.add_argument("--source", required=True)
    p.add_argument("--c-dir", required=True)
    p.add_argument("--lib-dir", required=True)
    p.add_argument("--temp-dir", required=True)
    p.add_argument("--json-out", required=True)
    p.add_argument("--limited-api-hex", required=True)
    p.add_argument("--extra-cflag", action="append", default=[])
    a = p.parse_args()

    out = {"module": a.name, "source": a.source, "ok": False,
           "python": sys.version.split()[0]}
    t0 = time.perf_counter()
    try:
        import Cython
        import sysconfig
        from Cython.Build import cythonize
        from Cython.Compiler import Options
        from setuptools import Extension, setup

        # Cython 3.1.8: docstrings is NOT a compiler directive; the global
        # Options toggle is the supported spelling (see setup_f0.py notes).
        Options.docstrings = False
        out["cython_version"] = Cython.__version__
        out["cflags_base"] = sysconfig.get_config_var("CFLAGS")
        out["options"] = {"docstrings": False, "emit_code_comments": False,
                          "language_level": 3,
                          "py_limited_api": a.limited_api_hex,
                          "extra_cflags": list(a.extra_cflag)}

        ext = Extension(
            a.name,
            [a.source],
            py_limited_api=True,
            define_macros=[("Py_LIMITED_API", a.limited_api_hex)],
            extra_compile_args=list(a.extra_cflag),
        )
        t_cy = time.perf_counter()
        ext_modules = cythonize(
            [ext],
            language_level=3,
            compiler_directives={"emit_code_comments": False},
            build_dir=a.c_dir,
        )
        out["cythonize_seconds"] = round(time.perf_counter() - t_cy, 2)
        setup(
            name="metricguard-f0-" + a.name.replace(".", "-"),
            version="0",
            ext_modules=ext_modules,
            packages=[],
            script_args=["build_ext",
                         "--build-lib", a.lib_dir,
                         "--build-temp", a.temp_dir],
        )
        out["ok"] = True
    except SystemExit as exc:  # distutils/setuptools error path
        out["error"] = "SystemExit: %s" % (exc,)
    except BaseException:
        out["error"] = traceback.format_exc()[-4000:]

    out["seconds"] = round(time.perf_counter() - t0, 2)
    ru_self = resource.getrusage(resource.RUSAGE_SELF)
    ru_child = resource.getrusage(resource.RUSAGE_CHILDREN)
    out["self_peak_mb"] = round(_rss_mb(ru_self.ru_maxrss), 1)
    out["child_peak_mb"] = round(_rss_mb(ru_child.ru_maxrss), 1)

    c_path = (Path(a.c_dir) / a.source).with_suffix(".c")
    if not c_path.is_file():
        stem = Path(a.source).stem
        hits = sorted(Path(a.c_dir).rglob(stem + ".c"))
        c_path = hits[0] if hits else None
    if c_path is not None and c_path.is_file():
        out["c_path"] = str(c_path)
        out["c_bytes"] = c_path.stat().st_size
        out["c_sha256"] = _sha256(c_path)

    so_dir = Path(a.lib_dir).joinpath(*a.name.split(".")[:-1])
    stem = a.name.split(".")[-1]
    sos = sorted(so_dir.glob(stem + ".*.so")) + sorted(so_dir.glob(stem + ".so"))
    if sos:
        so = sos[0]
        out["so_path"] = str(so)
        out["so_bytes"] = so.stat().st_size
        out["so_sha256"] = _sha256(so)
        out["so_abi3_named"] = so.name.endswith(".abi3.so")

    Path(a.json_out).write_text(json.dumps(out, indent=1) + "\\n",
                                encoding="utf-8")
    sys.exit(0 if out["ok"] else 1)


if __name__ == "__main__":
    # Guard REQUIRED: macOS spawn re-imports this module in cythonize workers.
    main()
'''

SMOKE_DRIVER_SRC = '''\
"""F0 import-smoke driver: import each module from a compiled lib tree.

argv: <lib_dir> [--interpreted name1,name2] <dotted-import-name>...
Protocol (JSON lines on stdout): {"_starting": name} before each import,
then a result record; {"_done": true} at the end. The parent uses the
_starting marker to attribute a hard interpreter crash (the abi3 failure
mode this hunts) to the exact module, and resumes after it.

Resolution contract (v1.1 harness-defect fix): the compiled lib dir is
inserted at sys.path[0], then `metricguard` is probed via find_spec (NO
module execution) — it must resolve to a compiled .so under the lib dir.
A wrong-origin resolution is a HARNESS misconfiguration (e.g. a source
install shadowing from site-packages), reported ONCE as
{"_harness_error": ...} + rc 5 — never as per-module artifact failures.

Compile-policy contract (v1.2, DEC-F0-001): names listed via --interpreted
are policy-excluded modules that ship INTERPRETED — they must resolve to a
.py UNDER THE LIB TREE (the materialized source copy). Everything else must
still resolve to a compiled .so under the lib.
"""
import importlib
import importlib.util
import json
import os
import sys


def main():
    lib = os.path.realpath(sys.argv[1])
    rest = sys.argv[2:]
    interpreted = set()
    if rest and rest[0] == "--interpreted":
        interpreted = set(n for n in rest[1].split(",") if n)
        rest = rest[2:]
    names = rest
    sys.path.insert(0, lib)

    spec = importlib.util.find_spec("metricguard")
    origin = os.path.realpath(spec.origin) if spec and spec.origin else None
    if origin is None or not (origin.endswith(".so") and origin.startswith(lib)):
        print(json.dumps({"_harness_error":
                          "metricguard resolves to %r, not a compiled .so under "
                          "%s (site-packages shadow, wrong lib dir, or missing "
                          "compiled __init__)" % (origin, lib)}), flush=True)
        sys.exit(5)

    for name in names:
        print(json.dumps({"_starting": name}), flush=True)
        rec = {"module": name}
        try:
            m = importlib.import_module(name)
            f = getattr(m, "__file__", "") or ""
            rec["file"] = f
            in_lib = os.path.realpath(f).startswith(lib)
            if name in interpreted:
                ok = in_lib and f.endswith(".py")
                rec["interpreted_by_policy"] = True
                if not ok:
                    rec["error"] = ("policy-excluded module did not resolve "
                                    "to the materialized .py under the lib")
            else:
                ok = in_lib and f.endswith(".so")
                if not ok:
                    rec["error"] = "resolved outside compiled lib or not a .so"
            rec["ok"] = ok
        except BaseException as exc:
            rec["ok"] = False
            rec["error"] = ("%s: %s" % (type(exc).__name__, exc))[:500]
        print(json.dumps(rec), flush=True)
    print(json.dumps({"_done": True}), flush=True)


if __name__ == "__main__":
    main()
'''

BREAKPOINT_BOOTSTRAP_SRC = '''\
"""F0 compiled breakpoint-test bootstrap (generated by f0_counted_run.py).

argv: <lib_dir> <worktree> <pytest args...>
Strips the PEP 660 editable finder (it SHADOWS sys.path — see
memory/reference_worktree_test_runner.md), purges metricguard from
sys.modules, prepends the compiled lib then the worktree, chdirs to the
worktree, and runs pytest in-process so `import metricguard.*` resolves to
the compiled .abi3.so tree.

Exit-code classes (v1.1): rc 4 = HARNESS (metricguard resolved outside the
compiled lib — sys.path/shadow misconfiguration); rc 5 = ARTIFACT (the
resolution was verified compiled-lib-first, but importing the compiled
package raised — a genuine compiled-artifact incompatibility, e.g. the v1
run's pydantic `cyfunction model_post_init` rejection in compiled
metricguard.models.finding). Other rc = pytest's own result.
"""
import os
import sys


def main():
    lib, wt = sys.argv[1], sys.argv[2]
    sys.meta_path = [
        f for f in sys.meta_path
        if "editable" not in (type(f).__module__ + type(f).__name__).lower()
    ]
    for m in [m for m in list(sys.modules)
              if m == "metricguard" or m.startswith("metricguard.")]:
        del sys.modules[m]
    sys.path.insert(0, wt)
    sys.path.insert(0, lib)
    os.chdir(wt)

    # HARNESS probe first (find_spec executes nothing): wrong-origin
    # resolution must surface as rc 4, never as an import traceback.
    import importlib.util
    spec = importlib.util.find_spec("metricguard")
    probe_origin = spec.origin if spec and spec.origin else None
    if probe_origin is None or not (probe_origin.endswith(".so")
                                    and probe_origin.startswith(lib)):
        print("[f0-bp] HARNESS-ERROR: metricguard resolves to %s (not a "
              "compiled .so under %s)" % (probe_origin, lib), flush=True)
        sys.exit(4)

    try:
        import metricguard
    except BaseException:
        import traceback
        print("[f0-bp] ARTIFACT-IMPORT-FAILURE: importing the compiled "
              "metricguard package raised (resolution order was verified "
              "compiled-lib-first above — this is NOT a sys.path/shadow "
              "harness issue):", flush=True)
        traceback.print_exc()
        sys.exit(5)
    origin = metricguard.__file__ or ""
    if not origin.startswith(lib):
        print("[f0-bp] HARNESS-ERROR: metricguard imported from %s (not the "
              "compiled lib %s)" % (origin, lib), flush=True)
        sys.exit(4)
    print("[f0-bp] metricguard origin: %s" % origin, flush=True)

    import pytest
    sys.exit(pytest.main(sys.argv[3:]))


if __name__ == "__main__":
    main()
'''


# --------------------------------------------------------------------------- #
# small utilities
# --------------------------------------------------------------------------- #
def _utc_now() -> str:
    return datetime.now(UTC).isoformat(timespec="seconds")


def _sha256_bytes(data: bytes) -> str:
    return hashlib.sha256(data).hexdigest()


def _run(
    cmd: list[Any],
    cwd: Path | None = None,
    env: dict[str, str] | None = None,
    timeout: float = 600.0,
) -> subprocess.CompletedProcess[str]:
    return subprocess.run(
        [str(c) for c in cmd],
        cwd=str(cwd) if cwd else None,
        env=env,
        capture_output=True,
        text=True,
        timeout=timeout,
        check=False,
    )


def _scrubbed_env() -> dict[str, str]:
    """Ambient env minus vars that silently change results (MG_FORCE_ENTERPRISE
    leaks into pytest — memory lesson) or hijack module resolution."""
    env = dict(os.environ)
    for key in ("MG_FORCE_ENTERPRISE", "PYTHONPATH", "PYTHONHOME", "PYTHONSTARTUP"):
        env.pop(key, None)
    return env


def _die(msg: str) -> NoReturn:
    print(f"[f0-counted] FATAL: {msg}", file=sys.stderr)
    sys.exit(2)


def _module_from_path(rel_path: str) -> str:
    return rel_path[: -len(".py")].replace("/", ".")


def _import_name(module: str) -> str:
    suffix = ".__init__"
    return module[: -len(suffix)] if module.endswith(suffix) else module


def _tail(text: str, n: int = 4000) -> str:
    return text[-n:]


# --------------------------------------------------------------------------- #
# CLI
# --------------------------------------------------------------------------- #
def parse_args(argv: list[str] | None = None) -> argparse.Namespace:
    p = argparse.ArgumentParser(
        prog="f0_counted_run",
        description="F0 COUNTED full-surface abi3 Cython build + audit runner.",
    )
    p.add_argument("--sha", required=True,
                   help="commit to pin the scratch worktree to (the locked engine SHA, "
                        "or lock+ET-002 once ruled)")
    p.add_argument("--worktree", required=True, type=Path,
                   help="isolated scratch worktree path (created if absent; NEVER the "
                        "main checkout)")
    p.add_argument("--evidence-dir", required=True, type=Path,
                   help="output dir for F0_COUNTED_REPORT.{json,md} + audit artifacts")
    p.add_argument("--workdir", type=Path, default=None,
                   help="build workspace (default: <worktree>-work; always outside the "
                        "worktree)")
    p.add_argument("--jobs", type=int, default=3,
                   help="max concurrent clang jobs (default 3 — rehearsal clang peaks "
                        "4.5-5.8 GB/TU on 24 GB RAM)")
    p.add_argument("--only-version", action="append", choices=list(ALL_VERSIONS),
                   default=None,
                   help="restrict the build loop to these interpreter versions "
                        "(partial rerun; verdict caps at PARTIAL)")
    p.add_argument("--modules", action="append", default=None,
                   help="comma-separated dotted modules or metricguard/... paths to "
                        "build (partial rerun; verdict caps at PARTIAL)")
    p.add_argument("--interpreter", action="append", default=None,
                   metavar="VER=PATH",
                   help="override an interpreter path, e.g. 3.11=/opt/python3.11")
    p.add_argument("--module-timeout-min", type=float, default=120.0,
                   help="per-module build timeout (default 120 min; cli.py rehearsal "
                        "wall was 53.6 min)")
    p.add_argument("--smoke-timeout-min", type=float, default=30.0,
                   help="per-batch import-smoke timeout (default 30 min)")
    p.add_argument("--breakpoints-python", type=Path, default=None,
                   help="dep-complete python for the compiled breakpoint tests "
                        "(default: <repo>/.venv/bin/python)")
    p.add_argument("--breakpoints-lib-version", default="3.12",
                   choices=list(ALL_VERSIONS),
                   help="which version's compiled lib the breakpoint tests run against")
    p.add_argument("--fixture-scan-cmd", default=None,
                   help="optional command for the compiled-fixture scan hook (runs via "
                        "bash -c with the compiled lib exported as MG_F0_LIB; when "
                        "omitted the hook is recorded as DEFERRED to the orchestrator)")
    p.add_argument("--extra-cflag", action="append", default=[],
                   help="extra C compiler flag per use (e.g. -O1 fallback for "
                        "pathological TUs); recorded in the build signature")
    p.add_argument("--reuse-c", action="store_true",
                   help="generate C once (first version) and reuse for later versions — "
                        "documented-safe per the Cython FAQ ('generated C code is "
                        "portable across supported Python versions'); default OFF for "
                        "per-version evidence self-containment")
    p.add_argument("--skip-dep-install", action="store_true",
                   help="do not install runtime dependencies into the per-version "
                        "smoke venvs (import smoke will then fail on any module "
                        "importing third-party deps — recorded, fail-closed). The "
                        "metricguard package itself is NEVER installed into the "
                        "smoke venvs (v1 harness defect: a source install shadowed "
                        "the compiled lib)")
    p.add_argument("--smoke-deps-extra", action="append", default=None,
                   metavar="EXTRA",
                   help="pyproject [project.optional-dependencies] extra to ALSO "
                        "install into the smoke venvs (repeatable). Default: none — "
                        "base [project.dependencies] only, matching the v1 dep "
                        "surface (engine rich/tree-sitter-grammar imports are "
                        "lazy/guarded). Self-referential extras (pro → "
                        "metricguard[...]) are expanded, never installed from an "
                        "index")
    p.add_argument("--resume", action="store_true",
                   help="explicit resume of a prior counted run in the same "
                        "--workdir. Asserts a v*/state.json with the CURRENT build "
                        "signature exists (wrong-workdir / changed-build-input "
                        "guard), then relies on the state-driven cache: a module is "
                        "'cached' (skipped) iff its recorded source sha256 matches "
                        "the manifest, the build signature (build-driver source + "
                        "Limited-API hex + --extra-cflag + --reuse-c + toolchain "
                        "pins) is unchanged, and its .so still exists — so ONLY "
                        "previously-failed or source-changed modules rebuild. "
                        "Audits, import smoke, breakpoints, the fixture hook, the "
                        "hazard census and venv dep-priming (now with a metricguard "
                        "purge+absence probe) ALWAYS re-run. Resume is automatic "
                        "even without this flag; the flag only adds the assertion "
                        "and records intent in the report")
    p.add_argument("--compile-policy", type=Path, default=None,
                   help="compile-policy JSON (factory/compile_policy.json, "
                        "DEC-F0-001): modules named by any predicate's "
                        "resolved_modules are EXCLUDED from compilation and "
                        "ship INTERPRETED — stale .so removed from lib, source "
                        ".py copied in (sha256-verified), recorded as "
                        "'interpreted-by-policy' (never a failure). The policy "
                        "sha256 joins the report + excluded-module records "
                        "ONLY; compiled-module cache keys are untouched")
    p.add_argument("--postflight-only", action="store_true",
                   help="skip the build pool: every selected non-excluded "
                        "module must already be cached (source sha256 + build "
                        "signature match, .so present) — anything else is a "
                        "recorded failure. Re-runs materialization, audits, "
                        "smoke, breakpoints, fixture hook, hazard census and "
                        "the report")
    p.add_argument("--skip-abi3audit-install", action="store_true",
                   help="skip installing abi3audit; force the symbol-scan fallback")
    p.add_argument("--est-signal-classifier-min", type=float, default=20.0,
                   help="TBD cost estimate for signal_classifier.py in minutes "
                        "(rehearsal failed pre-C-gen at the ET-002 del sites; update "
                        "after the first successful compile)")
    p.add_argument("--est-sec-per-line", type=float, default=0.0042,
                   help="fallback cost rate (max observed non-pathological rate: "
                        "fp_proof_layer 228s / 55217 lines)")
    p.add_argument("--expect-file-count", type=int, default=150,
                   help="expected tracked-.py count (census_20260720); mismatch is a "
                        "recorded failure")
    p.add_argument("--estimate-only", action="store_true",
                   help="print the time-budget estimate and exit without building. "
                        "READ-ONLY: derives the manifest from git plumbing at "
                        "--sha and creates NO worktree, NO workdir and NO "
                        "evidence files")
    # ── Build-time pin embedding (R4a/F4). All-or-nothing; omit every flag to
    # build an unpinned dev/rehearsal artifact with byte-identical behaviour to
    # every counted run before pins existed.
    p.add_argument("--embed-pins-pubkey", type=Path, default=None,
                   help="trust-root PUBLIC key file (32 raw bytes or hex). "
                        "Supplying it turns on PRE-COMPILE pin embedding, so "
                        "the pins land inside the compiled .so")
    p.add_argument("--embed-pins-obfkey", type=Path, default=None,
                   help="at-rest obfuscation key file (32 raw bytes or hex, "
                        "mode 0600 enforced; never printed or logged)")
    p.add_argument("--embed-pins-rulepack-version", default=None,
                   help="rulepack version the artifact is locked to")
    p.add_argument("--embed-pins-build-id", default=None,
                   help="engine build id recorded in the pinned lock, "
                        "e.g. 1.0.0+ff8beb1b0")
    p.add_argument("--embed-pins-rulepack", type=Path, default=None,
                   help="REQUIRED whenever pin embedding is requested: the "
                        ".mgrules pack the artifact will ship; the lock is "
                        "derived from its verified manifest so pin and pack "
                        "agree by construction")
    p.add_argument("--production-engine-version", default=None,
                   help="production engine version stamped into compiled "
                        "_build_info (must exactly equal pyproject.toml "
                        "[project].version at --sha)")
    p.add_argument("--production-engine-commit", default=None,
                   help="full 40-hex production engine commit stamped into "
                        "compiled _build_info (must exactly equal resolved "
                        "--sha)")
    p.add_argument(
        "--artifact-input-lock",
        type=Path,
        default=None,
        help="final canonical ARTIFACT_INPUT_LOCK used by this post-freeze "
        "production build",
    )
    p.add_argument(
        "--artifact-input-lock-file-sha256",
        default=None,
        help="externally frozen sha256 of the exact ARTIFACT_INPUT_LOCK file "
        "bytes; never derived as its own trust anchor",
    )
    p.add_argument(
        "--production-target",
        choices=_PRODUCTION_TARGETS,
        default=None,
        help="exact counted output target bound into the post-lock receipt",
    )
    p.add_argument(
        "--production-replica",
        choices=("a", "b"),
        default=None,
        help="independent counted replica bound into the post-lock receipt",
    )
    p.add_argument(
        "--production-invocation-id",
        default=None,
        help="stable non-secret counted-build invocation identifier",
    )
    p.add_argument(
        "--production-builder-id",
        default=None,
        help="stable non-secret protected builder identifier",
    )
    p.add_argument(
        "--runner-attestation-sha256",
        default=None,
        help="sha256 of the protected runner attestation; must equal the "
        "replica-specific AMI digest in ARTIFACT_INPUT_LOCK",
    )
    p.add_argument(
        "--production-output-build-version",
        choices=ALL_VERSIONS,
        default=None,
        help="F0 Python-version lib tree designated by the production receipt",
    )
    p.add_argument(
        "--protected-carrier-sha",
        default=None,
        help="approval-protected exact 40-hex commit of the carrier executing F0",
    )
    p.add_argument(
        "--macosx-deployment-target",
        default=None,
        help="locked macOS deployment target for wheel compilation; forbidden "
        "for non-macOS targets",
    )
    return p.parse_args(argv)


def _interpreters(args: argparse.Namespace) -> dict[str, str]:
    interps = dict(DEFAULT_INTERPRETERS)
    for spec in args.interpreter or []:
        ver, _, path = spec.partition("=")
        if ver not in ALL_VERSIONS or not path:
            _die(f"bad --interpreter spec: {spec!r} (want VER=PATH)")
        interps[ver] = path
    return interps


def _selected_versions(args: argparse.Namespace) -> list[str]:
    if not args.only_version:
        return list(ALL_VERSIONS)
    return [v for v in ALL_VERSIONS if v in set(args.only_version)]


def _selected_modules(
    manifest: dict[str, Any], args: argparse.Namespace
) -> list[dict[str, Any]]:
    entries = manifest["compiled_modules"]
    if not args.modules:
        return list(entries)
    wanted: set[str] = set()
    for chunk in args.modules:
        for raw in chunk.split(","):
            name = raw.strip()
            if not name:
                continue
            if name.endswith(".py"):
                name = _module_from_path(name)
            wanted.add(name)
    known = {e["module"] for e in entries}
    unknown = sorted(wanted - known)
    if unknown:
        _die(f"--modules not in the derived manifest: {unknown}")
    return [e for e in entries if e["module"] in wanted]


# --------------------------------------------------------------------------- #
# Compile policy (DEC-F0-001) — load + per-version lib materialization
# --------------------------------------------------------------------------- #
def load_compile_policy(
    path: Path, manifest: dict[str, Any]
) -> dict[str, Any]:
    """Load and validate a compile-policy JSON. Fail-closed: unknown modules
    (not in the derived manifest) or a malformed file abort the run — a policy
    that silently excludes nothing would fake a GO."""
    try:
        raw_bytes = path.read_bytes()
        policy = json.loads(raw_bytes)
    except (OSError, ValueError) as exc:
        _die(f"--compile-policy {path}: unreadable ({exc})")
    predicates = policy.get("predicates")
    if not isinstance(predicates, list) or not predicates:
        _die(f"--compile-policy {path}: no predicates[]")
    manifest_modules = {e["module"] for e in manifest["compiled_modules"]}
    excluded: dict[str, str] = {}  # module -> predicate id
    for pred in predicates:
        pid = str(pred.get("id", "?"))
        mods = pred.get("resolved_modules")
        if not isinstance(mods, list) or not mods:
            _die(f"--compile-policy predicate {pid!r}: empty resolved_modules")
        for raw in mods:
            mod = str(raw)
            if mod.endswith(".py"):
                mod = _module_from_path(mod)
            if mod not in manifest_modules:
                _die(
                    f"--compile-policy predicate {pid!r}: module {mod!r} is "
                    "not in the derived manifest (typo, or the surface moved "
                    "under the policy — re-run the derivation sweep)"
                )
            excluded[mod] = pid
    return {
        "path": str(path),
        "sha256": _sha256_bytes(raw_bytes),
        "version": policy.get("version"),
        "date": policy.get("date"),
        "decision_ref": policy.get("decision_ref"),
        "predicate_ids": [str(p.get("id", "?")) for p in predicates],
        "excluded": excluded,  # module -> predicate id
    }


def materialize_policy_modules(
    wt: Path,
    policy: dict[str, Any],
    manifest: dict[str, Any],
    lib_dir: Path,
) -> dict[str, Any]:
    """Per-version lib materialization for policy-excluded modules: remove any
    stale compiled .so (it would SHADOW the .py — FileFinder ranks extension
    suffixes above source), copy the pinned worktree source .py into the lib
    tree, and verify its sha256 against the manifest. Cache keys are NOT
    touched: on policy revocation the absent .so makes the module rebuild."""
    entries = {
        e["module"]: e
        for e in manifest["compiled_modules"]
        if e["module"] in policy["excluded"]
    }
    records: list[dict[str, Any]] = []
    ok = True
    for module, entry in sorted(entries.items()):
        rel = Path(entry["path"])
        dst = lib_dir / rel
        rec: dict[str, Any] = {
            "module": module,
            "path": entry["path"],
            "predicate": policy["excluded"][module],
            "policy_sha256": policy["sha256"],
        }
        removed: list[str] = []
        stem = rel.stem
        so_dir = lib_dir / rel.parent
        if so_dir.is_dir():
            for so in sorted(so_dir.glob(stem + ".*.so")) + sorted(
                so_dir.glob(stem + ".so")
            ):
                so.unlink()
                removed.append(so.name)
        rec["removed_stale_so"] = removed
        try:
            dst.parent.mkdir(parents=True, exist_ok=True)
            data = (wt / rel).read_bytes()
            dst.write_bytes(data)
            copied_sha = _sha256_bytes(data)
            rec["lib_py"] = str(dst)
            rec["source_sha256"] = copied_sha
            rec["sha_matches_manifest"] = copied_sha == entry["sha256"]
            if not rec["sha_matches_manifest"]:
                rec["error"] = (
                    f"materialized source sha {copied_sha[:12]} != manifest "
                    f"{entry['sha256'][:12]} (worktree drifted under the run?)"
                )
                ok = False
        except OSError as exc:
            rec["error"] = f"materialization failed: {exc}"
            ok = False
        records.append(rec)
    return {"ok": ok, "modules": records}


# --------------------------------------------------------------------------- #
# Phase A — worktree preflight (isolation + pin + cleanliness proofs)
# --------------------------------------------------------------------------- #
def _resolve_sha(repo_root: Path, sha: str) -> str:
    resolved = _run(["git", "-C", repo_root, "rev-parse", f"{sha}^{{commit}}"])
    if resolved.returncode != 0:
        _die(f"cannot resolve --sha {sha!r} in {repo_root}: {resolved.stderr.strip()}")
    return resolved.stdout.strip()


def preflight_worktree(args: argparse.Namespace, repo_root: Path) -> dict[str, Any]:
    wt: Path = args.worktree
    full_sha = _resolve_sha(repo_root, args.sha)

    if wt.resolve() == repo_root.resolve():
        _die("refusing to run on the main checkout — pass a scratch worktree path")

    if not wt.exists():
        added = _run(
            ["git", "-C", repo_root, "worktree", "add", "--detach", wt, full_sha],
            timeout=900,
        )
        if added.returncode != 0:
            _die(f"worktree add failed: {added.stderr.strip()}")

    if not (wt / ".git").is_file():
        _die(f"{wt} is not a linked git worktree (.git file missing) — refusing")

    head_proc = _run(["git", "-C", wt, "rev-parse", "HEAD"])
    if head_proc.returncode != 0:
        _die(
            "cannot prove scratch worktree HEAD: "
            f"git rc={head_proc.returncode} stderr={_tail(head_proc.stderr, 1000)!r}"
        )
    head = head_proc.stdout.strip()
    if head != full_sha:
        _die(f"worktree HEAD {head} != pinned {full_sha} — refusing (stale worktree?)")

    status_proc = _run(["git", "-C", wt, "status", "--porcelain"])
    status = status_proc.stdout
    if status_proc.returncode != 0:
        _die(
            "cannot prove scratch worktree cleanliness: "
            f"git status rc={status_proc.returncode} "
            f"stderr={_tail(status_proc.stderr, 1000)!r}"
        )
    if status.strip():
        _die(f"worktree not clean (counted runs allow NO source edits):\n{status}")

    return {
        "worktree": str(wt),
        "pinned_sha_arg": args.sha,
        "full_sha": full_sha,
        "head": head,
        "pre_run_status_porcelain_empty": True,
        "pre_run_status_rc": status_proc.returncode,
        "pre_run_status_stderr_tail": _tail(status_proc.stderr, 1000),
        "pre_run_head_rc": head_proc.returncode,
        "pre_run_head_stderr_tail": _tail(head_proc.stderr, 1000),
        "linked_worktree": True,
    }


def postflight_worktree(wt: Path, full_sha: str) -> tuple[dict[str, Any], list[str]]:
    failures: list[str] = []
    head_proc = _run(["git", "-C", wt, "rev-parse", "HEAD"])
    status_proc = _run(["git", "-C", wt, "status", "--porcelain"])
    head = head_proc.stdout.strip()
    status = status_proc.stdout
    if head_proc.returncode != 0:
        failures.append(
            "POST-RUN: HEAD proof unavailable: "
            f"git rc={head_proc.returncode} "
            f"stderr={_tail(head_proc.stderr, 1000)!r}"
        )
    elif head != full_sha:
        failures.append(f"POST-RUN: worktree HEAD moved to {head} (expected {full_sha})")
    if status_proc.returncode != 0:
        failures.append(
            "POST-RUN: cleanliness proof unavailable: "
            f"git status rc={status_proc.returncode} "
            f"stderr={_tail(status_proc.stderr, 1000)!r}"
        )
    elif status.strip():
        failures.append(f"POST-RUN: worktree dirty after run:\n{status.strip()}")
    return {
        "post_run_head": head,
        "post_run_head_rc": head_proc.returncode,
        "post_run_head_stderr_tail": _tail(head_proc.stderr, 1000),
        "post_run_status_porcelain_empty": (
            status_proc.returncode == 0 and not status.strip()
        ),
        "post_run_status_rc": status_proc.returncode,
        "post_run_status_stderr_tail": _tail(status_proc.stderr, 1000),
    }, failures


# --------------------------------------------------------------------------- #
# Phase A3 — build-time pin embedding (R4a / F4)
# --------------------------------------------------------------------------- #
PIN_TARGET_REL = "metricguard/core/rulepack.py"
EMBED_TOOL = Path(__file__).resolve().parent / "embed_pins.py"
BUILD_IDENTITY_TARGET_REL = "metricguard/core/_build_info.py"
BUILD_IDENTITY_TOOL = Path(__file__).resolve().parent / "embed_build_identity.py"
# The pin embedder rewrites three one-line literals and the build-identity
# embedder rewrites five. Anything outside those exact windows means a tool
# changed shape and the run must abort rather than compile an unaudited tree.
PIN_EXPECTED_NUMSTAT = ("3", "3", PIN_TARGET_REL)
IDENTITY_EXPECTED_NUMSTAT = ("5", "5", BUILD_IDENTITY_TARGET_REL)
# D-30 Option A: the PRE-freeze pinned-release tier stamps only the three
# release sentinels (IS_PRODUCTION_BUILD / ENGINE_VERSION / ENGINE_COMMIT);
# the lock-derived pair keeps its dev anchors because the artifact input lock
# does not exist yet.
PRE_FREEZE_IDENTITY_EXPECTED_NUMSTAT = ("3", "3", BUILD_IDENTITY_TARGET_REL)
PRE_FREEZE_TIER = "pre_freeze_release"
POST_FREEZE_TIER = "post_freeze_production"
PRE_FREEZE_BINDING_KIND = "PRE_FREEZE_RELEASE_IDENTITY"


def _validate_frozen_lock_file_sha256(value: object) -> str:
    if not isinstance(value, str) or not _SHA256_RE.fullmatch(value):
        _die(
            "--artifact-input-lock-file-sha256 must be exactly 64 lowercase "
            "hex characters"
        )
    return value


def _artifact_family_id(lock_file_sha256: str) -> str:
    return _ARTIFACT_FAMILY_PREFIX + _validate_frozen_lock_file_sha256(
        lock_file_sha256
    )


def _read_bound_artifact_input_lock(path: Path) -> tuple[bytes, tuple[int, int]]:
    """Read one stable regular lock file through a no-follow descriptor."""
    requested = Path(os.path.abspath(path.expanduser()))
    try:
        before = os.stat(requested, follow_symlinks=False)
    except OSError as exc:
        _die(f"cannot stat --artifact-input-lock {requested}: {exc}")
    if (
        not stat.S_ISREG(before.st_mode)
        or requested.is_symlink()
        or before.st_nlink != 1
    ):
        _die("--artifact-input-lock must be a single-link non-symlink regular file")
    flags = os.O_RDONLY | getattr(os, "O_NOFOLLOW", 0)
    try:
        fd = os.open(requested, flags)
    except OSError as exc:
        _die(f"cannot open --artifact-input-lock {requested}: {exc}")
    try:
        opened = os.fstat(fd)
        after_open = os.stat(requested, follow_symlinks=False)
        identity = (int(opened.st_dev), int(opened.st_ino))
        stable_before = (
            before.st_dev,
            before.st_ino,
            before.st_mode,
            before.st_nlink,
            before.st_size,
            before.st_mtime_ns,
            before.st_ctime_ns,
        )
        stable_opened = (
            opened.st_dev,
            opened.st_ino,
            opened.st_mode,
            opened.st_nlink,
            opened.st_size,
            opened.st_mtime_ns,
            opened.st_ctime_ns,
        )
        stable_after_open = (
            after_open.st_dev,
            after_open.st_ino,
            after_open.st_mode,
            after_open.st_nlink,
            after_open.st_size,
            after_open.st_mtime_ns,
            after_open.st_ctime_ns,
        )
        if (
            not stat.S_ISREG(opened.st_mode)
            or stable_opened != stable_before
            or stable_after_open != stable_before
        ):
            _die("--artifact-input-lock changed while it was being opened")
        chunks: list[bytes] = []
        size = 0
        while True:
            chunk = os.read(fd, 1024 * 1024)
            if not chunk:
                break
            size += len(chunk)
            if size > _MAX_ARTIFACT_INPUT_LOCK_BYTES:
                _die("--artifact-input-lock exceeds the 16 MiB release limit")
            chunks.append(chunk)
        final_fd = os.fstat(fd)
        final = os.stat(requested, follow_symlinks=False)
        stable_final_fd = (
            final_fd.st_dev,
            final_fd.st_ino,
            final_fd.st_mode,
            final_fd.st_nlink,
            final_fd.st_size,
            final_fd.st_mtime_ns,
            final_fd.st_ctime_ns,
        )
        stable_final = (
            final.st_dev,
            final.st_ino,
            final.st_mode,
            final.st_nlink,
            final.st_size,
            final.st_mtime_ns,
            final.st_ctime_ns,
        )
        if (
            stable_final_fd != stable_before
            or stable_final != stable_before
            or size != before.st_size
        ):
            _die("--artifact-input-lock changed while it was being read")
        return b"".join(chunks), identity
    finally:
        os.close(fd)


def _call_artifact_input_lock_verifier(
    path: Path, *, expected_file_sha256: str
) -> dict[str, Any]:
    """Invoke the canonical verifier without weakening its external anchor."""
    try:
        from scripts.factory.artifact_input_lock import (
            ArtifactInputLockError,
            verify_lock,
        )
    except ImportError:  # Direct execution with scripts/factory on sys.path.
        from artifact_input_lock import (  # type: ignore[import-not-found,no-redef]
            ArtifactInputLockError,
            verify_lock,
        )
    try:
        return verify_lock(
            _FACTORY_REPO_ROOT,
            path,
            expected_file_sha256=expected_file_sha256,
        )
    except (ArtifactInputLockError, OSError) as exc:
        _die(f"ARTIFACT_INPUT_LOCK verification failed: {exc}")


def _require_canonical_artifact_input_lock(record: object) -> dict[str, Any]:
    """Require the canonical producer's artifact and schema identity."""
    if (
        not isinstance(record, dict)
        or record.get("artifact") != "ARTIFACT_INPUT_LOCK"
        or record.get("schema_version") != ARTIFACT_INPUT_LOCK_SCHEMA_VERSION
    ):
        _die("ARTIFACT_INPUT_LOCK artifact/schema identity is invalid")
    return record


def _verified_artifact_input_lock_contract(
    path_value: object, expected_file_sha256_value: object
) -> dict[str, Any]:
    if not isinstance(path_value, Path):
        _die("protected production stamping requires --artifact-input-lock")
    expected_file_sha256 = _validate_frozen_lock_file_sha256(
        expected_file_sha256_value
    )
    before, before_identity = _read_bound_artifact_input_lock(path_value)
    observed_before = hashlib.sha256(before).hexdigest()
    if observed_before != expected_file_sha256:
        _die(
            "ARTIFACT_INPUT_LOCK file sha256 differs from the externally frozen "
            f"digest ({observed_before} != {expected_file_sha256})"
        )
    verified = _require_canonical_artifact_input_lock(
        _call_artifact_input_lock_verifier(
            path_value,
            expected_file_sha256=expected_file_sha256,
        )
    )
    after, after_identity = _read_bound_artifact_input_lock(path_value)
    if (
        after_identity != before_identity
        or after != before
        or hashlib.sha256(after).hexdigest() != expected_file_sha256
    ):
        _die("ARTIFACT_INPUT_LOCK changed during canonical verification")
    return {
        "path": str(Path(os.path.abspath(path_value.expanduser()))),
        "file_sha256": expected_file_sha256,
        "artifact_family_id": _artifact_family_id(expected_file_sha256),
        "record": verified,
    }


def _select_replica_runner_ami(
    lock: dict[str, Any], target: dict[str, Any], replica: str
) -> dict[str, Any]:
    """Resolve one target-projected, replica-specific builder AMI."""

    names = target.get("immutable_bases")
    bases = lock.get("immutable_bases")
    if (
        not isinstance(names, list)
        or not names
        or any(not isinstance(name, str) for name in names)
        or len(names) != len(set(names))
        or not isinstance(bases, list)
    ):
        _die("ARTIFACT_INPUT_LOCK target immutable-base projection is malformed")
    projected_names = set(names)
    matches = [
        base
        for base in bases
        if isinstance(base, dict)
        and isinstance(base.get("name"), str)
        and base.get("name") in projected_names
        and base.get("kind") == "ami"
        and base.get("replica") == replica
    ]
    if len(matches) != 1:
        _die(
            "ARTIFACT_INPUT_LOCK target must select exactly one builder AMI "
            f"for production replica {replica}"
        )
    selected = dict(matches[0])
    digest = selected.get("sha256")
    if not isinstance(digest, str) or not _SHA256_RE.fullmatch(digest):
        _die("ARTIFACT_INPUT_LOCK builder AMI lacks a valid attestation sha256")
    return selected


def pins_requested(args: argparse.Namespace) -> bool:
    return any(
        value is not None
        for value in (
            args.embed_pins_pubkey,
            args.embed_pins_obfkey,
            args.embed_pins_rulepack_version,
            args.embed_pins_build_id,
            args.embed_pins_rulepack,
            getattr(args, "production_engine_version", None),
            getattr(args, "production_engine_commit", None),
            getattr(args, "artifact_input_lock", None),
            getattr(args, "artifact_input_lock_file_sha256", None),
            getattr(args, "production_target", None),
            getattr(args, "production_replica", None),
            getattr(args, "production_invocation_id", None),
            getattr(args, "production_builder_id", None),
            getattr(args, "runner_attestation_sha256", None),
            getattr(args, "production_output_build_version", None),
            getattr(args, "protected_carrier_sha", None),
        )
    )


# D-30 Option A arg partition. The RELEASE set is shared by both pinned
# tiers; the RECEIPT set exists only post-freeze (it names the lock and the
# counted-fleet output receipt, which cannot exist before the freeze).
_RELEASE_PIN_FLAGS: tuple[tuple[str, str], ...] = (
    ("--embed-pins-pubkey", "embed_pins_pubkey"),
    ("--embed-pins-obfkey", "embed_pins_obfkey"),
    ("--embed-pins-rulepack-version", "embed_pins_rulepack_version"),
    ("--embed-pins-build-id", "embed_pins_build_id"),
    ("--embed-pins-rulepack", "embed_pins_rulepack"),
    ("--production-engine-version", "production_engine_version"),
    ("--production-engine-commit", "production_engine_commit"),
)
_POST_FREEZE_RECEIPT_FLAGS: tuple[tuple[str, str], ...] = (
    ("--artifact-input-lock", "artifact_input_lock"),
    ("--artifact-input-lock-file-sha256", "artifact_input_lock_file_sha256"),
    ("--production-target", "production_target"),
    ("--production-replica", "production_replica"),
    ("--production-invocation-id", "production_invocation_id"),
    ("--production-builder-id", "production_builder_id"),
    ("--runner-attestation-sha256", "runner_attestation_sha256"),
    ("--production-output-build-version", "production_output_build_version"),
    ("--protected-carrier-sha", "protected_carrier_sha"),
)


def pin_tier(args: argparse.Namespace) -> str | None:
    """Partition the protected-stamping args into exactly three legal shapes.

    * ``None`` — no protected flag at all: unpinned development/rehearsal.
    * ``PRE_FREEZE_TIER`` — the complete 7-flag release set and NO receipt
      flag (D-30 Option A): pins + the 3-sentinel identity, producing the
      pinned pre-freeze F0 report that ``artifact_input_lock.py`` requires
      as its input. The lock does not exist yet, so no receipt flag is
      acceptable in this shape.
    * ``POST_FREEZE_TIER`` — the complete 16-flag contract, exactly as
      before: pins + the 5-sentinel identity + the counted-fleet output
      receipt. This shape's behavior is deliberately byte-unchanged.

    Any other combination dies: a pinned artifact that still reports a
    development identity, or a production receipt whose pins were omitted,
    is not a valid intermediate state.
    """
    release = {
        flag: getattr(args, dest, None) for flag, dest in _RELEASE_PIN_FLAGS
    }
    receipt = {
        flag: getattr(args, dest, None)
        for flag, dest in _POST_FREEZE_RECEIPT_FLAGS
    }
    release_missing = sorted(k for k, v in release.items() if v is None)
    receipt_missing = sorted(k for k, v in receipt.items() if v is None)
    if not release_missing and not receipt_missing:
        return POST_FREEZE_TIER
    if not release_missing and len(receipt_missing) == len(receipt):
        return PRE_FREEZE_TIER
    if len(release_missing) == len(release) and len(receipt_missing) == len(receipt):
        return None
    missing = release_missing + receipt_missing
    _die(
        "protected production stamping is all-or-nothing; missing "
        f"{', '.join(sorted(missing))}. Pass all five --embed-pins-* "
        "flags plus the complete production engine, input-lock, builder, "
        "and output-receipt contract; or (pre-freeze pinned-release tier) "
        "the five --embed-pins-* flags plus --production-engine-version and "
        "--production-engine-commit ONLY; or pass none for an unpinned "
        "development/rehearsal artifact."
    )
    raise AssertionError("unreachable")  # _die never returns


def validate_pin_args(args: argparse.Namespace) -> None:
    """Die unless the protected-stamping args form one of the legal tiers."""
    pin_tier(args)


def _verify_protected_carrier_sha(value: object) -> dict[str, Any]:
    """Prove the executing repository is the exact clean approved carrier."""

    if not isinstance(value, str) or not _COMMIT_RE.fullmatch(value):
        _die("--protected-carrier-sha must be exactly 40 lowercase hex characters")
    head_proc = _run(["git", "-C", _FACTORY_REPO_ROOT, "rev-parse", "HEAD"])
    status_proc = _run(
        [
            "git",
            "-C",
            _FACTORY_REPO_ROOT,
            "status",
            "--porcelain=v1",
            "--untracked-files=all",
        ]
    )
    head = head_proc.stdout.strip()
    if head_proc.returncode != 0 or head != value:
        _die(
            "executing carrier commit differs from --protected-carrier-sha "
            f"({head!r} != {value!r})"
        )
    if status_proc.returncode != 0 or status_proc.stdout.strip():
        _die("executing protected carrier is not a provably clean checkout")
    return {
        "expected_sha": value,
        "observed_sha": head,
        "status_porcelain_empty": True,
    }


def validate_production_identity_contract(
    wt: Path, args: argparse.Namespace, full_sha: str
) -> dict[str, Any] | None:
    """Bind the requested identity to the pinned source before any mutation.

    The version is source-controlled in ``pyproject.toml`` and the commit is
    the fully-resolved F0 input.  The rulepack build id uses the established
    ``<version>+<sha9>`` convention.  All three must agree exactly; accepting a
    caller-provided alternative would let packaging metadata, compiled runtime
    identity, and the rulepack lock describe different products.
    """
    validate_pin_args(args)
    if not pins_requested(args):
        return None
    if pin_tier(args) == PRE_FREEZE_TIER:
        # Defensive: this helper is post-freeze-only. The pre-freeze release
        # tier has its own contract validator and must never reach the
        # receipt-shaped checks below.
        _die(
            "production identity contract requires the full post-freeze "
            "receipt set; the pre-freeze release tier uses "
            "validate_prefreeze_release_contract"
        )
    protected_carrier_sha = getattr(args, "protected_carrier_sha", None)
    if not isinstance(protected_carrier_sha, str) or not _COMMIT_RE.fullmatch(
        protected_carrier_sha
    ):
        _die("--protected-carrier-sha must be exactly 40 lowercase hex characters")

    protected_identities: set[tuple[int, int]] = set()
    for rel in (PIN_TARGET_REL, BUILD_IDENTITY_TARGET_REL):
        target = wt / rel
        tracked = _run(["git", "-C", wt, "ls-files", "--error-unmatch", "--", rel])
        try:
            target_stat = target.lstat()
        except OSError:
            target_stat = None
        if (
            target_stat is None
            or not stat.S_ISREG(target_stat.st_mode)
            or target.is_symlink()
            or target_stat.st_nlink != 1
            or tracked.returncode != 0
        ):
            _die(
                "protected production target must be a tracked, non-symlink, "
                f"single-link regular file before any mutation: {rel}"
            )
        identity = (int(target_stat.st_dev), int(target_stat.st_ino))
        if identity in protected_identities:
            _die("protected production targets must not alias the same inode")
        protected_identities.add(identity)

    version = str(args.production_engine_version)
    commit = str(args.production_engine_commit)
    if commit != full_sha:
        _die(
            "--production-engine-commit must exactly equal the resolved F0 "
            f"--sha {full_sha}; got {commit!r}"
        )

    pyproject_path = wt / "pyproject.toml"
    try:
        pyproject = tomllib.loads(pyproject_path.read_text(encoding="utf-8"))
        project = pyproject["project"]
        source_version = project["version"]
    except (OSError, tomllib.TOMLDecodeError, KeyError, TypeError) as exc:
        _die(
            "cannot derive the pinned production version from "
            f"{pyproject_path} [project].version: {exc}"
        )
    if not isinstance(source_version, str) or not source_version:
        _die(
            f"{pyproject_path} [project].version is not a non-empty string"
        )
    if version != source_version:
        _die(
            "--production-engine-version must exactly equal the pinned "
            f"pyproject.toml [project].version {source_version!r}; got "
            f"{version!r}"
        )

    expected_build_id = f"{version}+{full_sha[:9]}"
    if args.embed_pins_build_id != expected_build_id:
        _die(
            "--embed-pins-build-id must use the production identity convention "
            f"{expected_build_id!r}; got {args.embed_pins_build_id!r}"
        )
    invocation_id = args.production_invocation_id
    if (
        not isinstance(invocation_id, str)
        or not _SAFE_INVOCATION_RE.fullmatch(invocation_id)
    ):
        _die("--production-invocation-id must be a stable non-secret identifier")
    builder_id = getattr(args, "production_builder_id", None)
    if (
        not isinstance(builder_id, str)
        or not _SAFE_BUILDER_ID_RE.fullmatch(builder_id)
    ):
        _die("--production-builder-id must be a stable non-secret identifier")
    runner_attestation_sha256 = getattr(args, "runner_attestation_sha256", None)
    if (
        not isinstance(runner_attestation_sha256, str)
        or not _SHA256_RE.fullmatch(runner_attestation_sha256)
    ):
        _die(
            "--runner-attestation-sha256 must be exactly 64 lowercase "
            "hex characters"
        )
    if args.production_target not in _PRODUCTION_TARGETS:
        _die("--production-target is not a supported counted target")
    if args.production_replica not in {"a", "b"}:
        _die("--production-replica must be exactly 'a' or 'b'")
    if args.production_output_build_version not in ALL_VERSIONS:
        _die("--production-output-build-version must be 3.11, 3.12, or 3.13")

    lock_contract = _verified_artifact_input_lock_contract(
        getattr(args, "artifact_input_lock", None),
        getattr(args, "artifact_input_lock_file_sha256", None),
    )
    lock = lock_contract["record"]
    if lock.get("artifact_version") != version:
        _die("ARTIFACT_INPUT_LOCK artifact_version differs from production version")
    if lock.get("artifact_source_commit") != full_sha:
        _die("ARTIFACT_INPUT_LOCK artifact_source_commit differs from F0 --sha")
    baseline = lock.get("baseline")
    locked_engine_commit = (
        baseline.get("locked_engine_commit") if isinstance(baseline, dict) else None
    )
    if not isinstance(locked_engine_commit, str) or not _COMMIT_RE.fullmatch(
        locked_engine_commit
    ):
        _die("ARTIFACT_INPUT_LOCK locked engine commit is malformed")
    # The terminal validation engine and the later artifact-source commit are
    # deliberately distinct identities.  The canonical lock verifier proves
    # their relationship; F0 must never collapse them into an equality check.
    source_date_epoch = lock.get("source_date_epoch")
    if (
        isinstance(source_date_epoch, bool)
        or not isinstance(source_date_epoch, int)
        or source_date_epoch <= 0
    ):
        _die("ARTIFACT_INPUT_LOCK SOURCE_DATE_EPOCH is malformed")
    lock_payload_sha256 = lock.get("lock_sha256")
    if not isinstance(lock_payload_sha256, str) or not _SHA256_RE.fullmatch(
        lock_payload_sha256
    ):
        _die("ARTIFACT_INPUT_LOCK payload sha256 is malformed")
    targets = lock.get("targets")
    matches = [
        target
        for target in targets if isinstance(target, dict) and target.get("name") == args.production_target
    ] if isinstance(targets, list) else []
    if len(matches) != 1:
        _die("ARTIFACT_INPUT_LOCK lacks the exact production target contract")
    target_contract = matches[0]
    build_environment = target_contract.get("build_environment")
    runner_ami = _select_replica_runner_ami(
        lock, target_contract, str(args.production_replica)
    )
    if runner_ami["sha256"] != runner_attestation_sha256:
        _die(
            "--runner-attestation-sha256 differs from the exact "
            "target/replica builder AMI in ARTIFACT_INPUT_LOCK"
        )
    expected_deployment = {
        "wheel-macosx_14_0_arm64": "14.0",
        "wheel-macosx_15_0_x86_64": "15.0",
    }.get(str(args.production_target))
    expected_environment = (
        {"MACOSX_DEPLOYMENT_TARGET": expected_deployment}
        if expected_deployment is not None
        else {}
    )
    if build_environment != expected_environment:
        _die("ARTIFACT_INPUT_LOCK target build environment is noncanonical")
    requested_deployment = getattr(args, "macosx_deployment_target", None)
    ambient_deployment = os.environ.get("MACOSX_DEPLOYMENT_TARGET")
    if requested_deployment != expected_deployment:
        _die(
            "--macosx-deployment-target must exactly match the locked target "
            f"environment ({expected_deployment!r})"
        )
    if ambient_deployment is not None and ambient_deployment != expected_deployment:
        _die("ambient MACOSX_DEPLOYMENT_TARGET conflicts with the locked target")
    return {
        "engine_version": version,
        "engine_commit": commit,
        "pyproject_version": source_version,
        "expected_engine_build_id": expected_build_id,
        "artifact_input_lock_path": lock_contract["path"],
        "artifact_input_lock_file_sha256": lock_contract["file_sha256"],
        "artifact_family_id": lock_contract["artifact_family_id"],
        "locked_engine_commit": locked_engine_commit,
        "source_date_epoch": source_date_epoch,
        "production_target": args.production_target,
        "production_replica": args.production_replica,
        "production_invocation_id": invocation_id,
        "production_builder_id": builder_id,
        "runner_attestation_sha256": runner_attestation_sha256,
        "runner_ami": runner_ami,
        "production_output_build_version": args.production_output_build_version,
        "artifact_input_lock_payload_sha256": lock_payload_sha256,
        "build_environment": build_environment,
        "protected_carrier_sha": protected_carrier_sha,
    }


def validate_prefreeze_release_contract(
    wt: Path, args: argparse.Namespace, full_sha: str
) -> dict[str, Any]:
    """Bind the D-30 pre-freeze release identity to the pinned source.

    The same source-agreement rules as the post-freeze contract apply —
    version from ``pyproject.toml``, commit == the resolved F0 input, build
    id ``<version>+<sha9>`` — but no lock, target, replica, builder or
    carrier exists yet, so none is accepted (``pin_tier`` already enforces
    the arg shape; this validator proves the values).
    """
    if pin_tier(args) != PRE_FREEZE_TIER:
        _die(
            "pre-freeze release contract requires exactly the five "
            "--embed-pins-* flags plus --production-engine-version and "
            "--production-engine-commit"
        )

    protected_identities: set[tuple[int, int]] = set()
    for rel in (PIN_TARGET_REL, BUILD_IDENTITY_TARGET_REL):
        target = wt / rel
        tracked = _run(["git", "-C", wt, "ls-files", "--error-unmatch", "--", rel])
        try:
            target_stat = target.lstat()
        except OSError:
            target_stat = None
        if (
            target_stat is None
            or not stat.S_ISREG(target_stat.st_mode)
            or target.is_symlink()
            or target_stat.st_nlink != 1
            or tracked.returncode != 0
        ):
            _die(
                "protected production target must be a tracked, non-symlink, "
                f"single-link regular file before any mutation: {rel}"
            )
        identity = (int(target_stat.st_dev), int(target_stat.st_ino))
        if identity in protected_identities:
            _die("protected production targets must not alias the same inode")
        protected_identities.add(identity)

    version = str(args.production_engine_version)
    commit = str(args.production_engine_commit)
    if commit != full_sha:
        _die(
            "--production-engine-commit must exactly equal the resolved F0 "
            f"--sha {full_sha}; got {commit!r}"
        )

    pyproject_path = wt / "pyproject.toml"
    try:
        pyproject = tomllib.loads(pyproject_path.read_text(encoding="utf-8"))
        project = pyproject["project"]
        source_version = project["version"]
    except (OSError, tomllib.TOMLDecodeError, KeyError, TypeError) as exc:
        _die(
            "cannot derive the pinned production version from "
            f"{pyproject_path} [project].version: {exc}"
        )
    if not isinstance(source_version, str) or not source_version:
        _die(
            f"{pyproject_path} [project].version is not a non-empty string"
        )
    if version != source_version:
        _die(
            "--production-engine-version must exactly equal the pinned "
            f"pyproject.toml [project].version {source_version!r}; got "
            f"{version!r}"
        )

    expected_build_id = f"{version}+{full_sha[:9]}"
    if args.embed_pins_build_id != expected_build_id:
        _die(
            "--embed-pins-build-id must use the production identity convention "
            f"{expected_build_id!r}; got {args.embed_pins_build_id!r}"
        )
    return {
        "tier": PRE_FREEZE_TIER,
        "engine_version": version,
        "engine_commit": commit,
        "pyproject_version": source_version,
        "expected_engine_build_id": expected_build_id,
        "build_environment": {},
    }


def _apply_locked_build_environment(
    contract: dict[str, Any] | None,
) -> tuple[bool, str | None]:
    """Install the one target-specific compiler environment variable."""

    existed = "MACOSX_DEPLOYMENT_TARGET" in os.environ
    previous = os.environ.get("MACOSX_DEPLOYMENT_TARGET")
    environment = contract.get("build_environment", {}) if contract else {}
    deployment = environment.get("MACOSX_DEPLOYMENT_TARGET")
    if deployment is None:
        os.environ.pop("MACOSX_DEPLOYMENT_TARGET", None)
    else:
        os.environ["MACOSX_DEPLOYMENT_TARGET"] = deployment
    return existed, previous


def _restore_locked_build_environment(previous: tuple[bool, str | None]) -> None:
    existed, value = previous
    if existed:
        assert value is not None
        os.environ["MACOSX_DEPLOYMENT_TARGET"] = value
    else:
        os.environ.pop("MACOSX_DEPLOYMENT_TARGET", None)


def _write_atomic_json_receipt(path: Path, value: dict[str, Any]) -> str:
    """Atomically publish canonical JSON and return its exact file digest."""
    data = (
        json.dumps(value, sort_keys=True, indent=1, default=str) + "\n"
    ).encode("utf-8")
    path.parent.mkdir(parents=True, exist_ok=True)
    temporary: str | None = None
    try:
        with tempfile.NamedTemporaryFile(
            mode="wb",
            dir=path.parent,
            prefix=f".{path.name}.",
            suffix=".tmp",
            delete=False,
        ) as stream:
            temporary = stream.name
            stream.write(data)
            stream.flush()
            os.fsync(stream.fileno())
        os.chmod(temporary, 0o600)
        os.replace(temporary, path)
        temporary = None
        directory_fd = os.open(path.parent, os.O_RDONLY)
        try:
            os.fsync(directory_fd)
        finally:
            os.close(directory_fd)
    finally:
        if temporary is not None:
            try:
                os.unlink(temporary)
            except FileNotFoundError:
                pass
    return hashlib.sha256(data).hexdigest()


def _canonical_payload_sha256(value: dict[str, Any]) -> str:
    data = json.dumps(
        value,
        sort_keys=True,
        separators=(",", ":"),
        ensure_ascii=False,
    ).encode("utf-8")
    return hashlib.sha256(data).hexdigest()


def _post_lock_builder_provenance_is_valid(
    identity_embed: object, payload: object
) -> bool:
    """Validate the runner provenance binding at every post-lock capstone."""

    if not isinstance(identity_embed, dict) or not isinstance(payload, dict):
        return False
    contract = identity_embed.get("contract")
    if not isinstance(contract, dict):
        return False
    builder_id = payload.get("builder_id")
    attestation_sha256 = payload.get("runner_attestation_sha256")
    runner_ami = contract.get("runner_ami")
    return bool(
        contract.get("production_target") in _PRODUCTION_TARGETS
        and contract.get("production_replica") in {"a", "b"}
        and payload.get("target") == contract.get("production_target")
        and payload.get("replica") == contract.get("production_replica")
        and isinstance(builder_id, str)
        and _SAFE_BUILDER_ID_RE.fullmatch(builder_id)
        and builder_id == contract.get("production_builder_id")
        and isinstance(attestation_sha256, str)
        and _SHA256_RE.fullmatch(attestation_sha256)
        and attestation_sha256 == contract.get("runner_attestation_sha256")
        and isinstance(runner_ami, dict)
        and runner_ami.get("kind") == "ami"
        and runner_ami.get("replica") == contract.get("production_replica")
        and runner_ami.get("sha256") == attestation_sha256
    )


def _stable_regular_file_bytes(path: Path, *, label: str) -> bytes:
    """Read one immutable, single-link regular file through its bound inode."""
    requested = Path(os.path.abspath(path))
    try:
        initial = os.stat(requested, follow_symlinks=False)
    except OSError as exc:
        _die(f"cannot inspect {label} {requested}: {exc}")
    if (
        not stat.S_ISREG(initial.st_mode)
        or requested.is_symlink()
        or initial.st_nlink != 1
    ):
        _die(f"{label} must be a single-link regular non-symlink file")
    stable_initial = (
        initial.st_dev,
        initial.st_ino,
        initial.st_mode,
        initial.st_nlink,
        initial.st_size,
        initial.st_mtime_ns,
        initial.st_ctime_ns,
    )
    flags = os.O_RDONLY | getattr(os, "O_NOFOLLOW", 0)
    try:
        descriptor = os.open(requested, flags)
    except OSError as exc:
        _die(f"cannot open {label} {requested}: {exc}")
    try:
        opened = os.fstat(descriptor)
        stable_opened = (
            opened.st_dev,
            opened.st_ino,
            opened.st_mode,
            opened.st_nlink,
            opened.st_size,
            opened.st_mtime_ns,
            opened.st_ctime_ns,
        )
        if stable_opened != stable_initial:
            _die(f"{label} changed while opening")
        chunks: list[bytes] = []
        while chunk := os.read(descriptor, 1024 * 1024):
            chunks.append(chunk)
        final_fd = os.fstat(descriptor)
    finally:
        os.close(descriptor)
    final_path = os.stat(requested, follow_symlinks=False)
    stable_final_fd = (
        final_fd.st_dev,
        final_fd.st_ino,
        final_fd.st_mode,
        final_fd.st_nlink,
        final_fd.st_size,
        final_fd.st_mtime_ns,
        final_fd.st_ctime_ns,
    )
    stable_final_path = (
        final_path.st_dev,
        final_path.st_ino,
        final_path.st_mode,
        final_path.st_nlink,
        final_path.st_size,
        final_path.st_mtime_ns,
        final_path.st_ctime_ns,
    )
    data = b"".join(chunks)
    if (
        stable_final_fd != stable_initial
        or stable_final_path != stable_initial
        or len(data) != initial.st_size
    ):
        _die(f"{label} changed while reading")
    return data


def _receipt_file_identity(path: Path, *, basename: str, label: str) -> dict[str, Any]:
    data = _stable_regular_file_bytes(path, label=label)
    return {
        "basename": basename,
        "sha256": hashlib.sha256(data).hexdigest(),
        "size_bytes": len(data),
    }


def _compiled_lib_identity(
    report: dict[str, Any], workdir: Path, build_version: str
) -> dict[str, Any]:
    lib_dir = workdir / f"v{build_version}" / "lib"
    records = report.get("builds", {}).get(build_version)
    if not isinstance(records, list) or not records:
        _die(
            "production output build version has no successful compiled-lib "
            f"records: {build_version}"
        )
    entries: list[dict[str, Any]] = []
    seen: set[str] = set()
    for record in records:
        if not isinstance(record, dict) or not isinstance(record.get("path"), str):
            _die("production compiled-lib receipt encountered a malformed build record")
        source_path = str(record["path"])
        if record.get("status") == "interpreted-by-policy":
            artifact_path = lib_dir / source_path
            relpath = source_path
        elif record.get("status") in {"ok", "cached"}:
            so_path = record.get("so_path")
            if not isinstance(so_path, str):
                _die(f"compiled-lib receipt lacks so_path for {source_path}")
            artifact_path = Path(so_path)
            try:
                relpath = artifact_path.resolve().relative_to(lib_dir.resolve()).as_posix()
            except (OSError, ValueError):
                _die(f"compiled-lib receipt so_path escapes selected lib: {so_path}")
        else:
            _die(f"compiled-lib receipt has unsuccessful status for {source_path}")
        if relpath in seen:
            _die(f"compiled-lib receipt repeats output path {relpath}")
        seen.add(relpath)
        data = _stable_regular_file_bytes(
            artifact_path, label=f"compiled-lib output {relpath}"
        )
        entries.append(
            {
                "path": relpath,
                "sha256": hashlib.sha256(data).hexdigest(),
                "size_bytes": len(data),
            }
        )
    entries.sort(key=lambda item: str(item["path"]))
    tree_sha256 = _canonical_payload_sha256({"entries": entries})
    return {
        "path": "lib",
        "sha256": tree_sha256,
        "file_count": len(entries),
        "size_bytes": sum(int(item["size_bytes"]) for item in entries),
    }


def emit_post_lock_output_receipt(
    *,
    report: dict[str, Any],
    identity_embed: dict[str, Any] | None,
    verdict: str,
    report_path: Path,
    manifest_path: Path,
    workdir: Path,
    evidence_dir: Path,
) -> dict[str, Any] | None:
    """Publish the cycle-free standalone receipt after the final report."""
    if identity_embed is None or verdict != "GO":
        return None
    if identity_embed.get("tier") == PRE_FREEZE_TIER:
        # D-30: a pre-freeze release run must never publish a production
        # output receipt — the receipt IS the post-freeze evidence the lock
        # validator forbids in its own input graph.
        return None
    post_lock_output = identity_embed.get("post_lock_output")
    if (
        not isinstance(post_lock_output, dict)
        or set(post_lock_output) != {"payload", "payload_sha256"}
        or not isinstance(post_lock_output.get("payload"), dict)
        or post_lock_output.get("payload_sha256")
        != _canonical_payload_sha256(post_lock_output["payload"])
        or not _post_lock_builder_provenance_is_valid(
            identity_embed, post_lock_output["payload"]
        )
    ):
        _die("cannot publish standalone F0 receipt from an invalid payload")
    receipt_build_version = post_lock_output["payload"].get("build_version")
    if not isinstance(receipt_build_version, str):
        _die("post-lock F0 payload has no selected build version")
    standalone_receipt = {
        "record": POST_LOCK_F0_OUTPUT_RECORD,
        "schema_version": POST_LOCK_F0_OUTPUT_SCHEMA_VERSION,
        "payload": post_lock_output["payload"],
        "payload_sha256": post_lock_output["payload_sha256"],
        "report": _receipt_file_identity(
            report_path,
            basename=report_path.name,
            label="final F0 report",
        ),
        "manifest": _receipt_file_identity(
            manifest_path,
            basename=manifest_path.name,
            label="final F0 manifest",
        ),
        "compiled_lib": _compiled_lib_identity(
            report, workdir, receipt_build_version
        ),
    }
    receipt_path = evidence_dir / "POST_LOCK_F0_PRODUCTION_OUTPUT.json"
    receipt_sha256 = _write_atomic_json_receipt(receipt_path, standalone_receipt)
    return {
        "path": str(receipt_path.resolve()),
        "sha256": receipt_sha256,
        "record": standalone_receipt,
    }


def embed_build_pins(
    wt: Path, args: argparse.Namespace, evidence_dir: Path
) -> dict[str, Any]:
    """Stamp the production pins into the counted worktree BEFORE compiling.

    The "counted runs allow NO source edits" invariant is NARROWED here, never
    dropped. For the duration of the compile exactly ONE tracked file may
    differ, and only by the three anchored pin literals: the porcelain set and
    the numstat are both asserted against a fixed expectation, the resulting
    file digest is recorded, and :func:`restore_build_pins` puts the tree back
    BEFORE `postflight_worktree` runs its unchanged cleanliness proof. So the
    run still ends with a clean tree at the pinned SHA, and the artifact's
    departure from that SHA is fully described by PIN_EMBED_RECORD.json.

    The embed must precede `derive_manifest`, or the manifest's per-module
    sha256 would describe source that is not what gets compiled.
    """
    # Keep this guard at the mutation boundary as well as in ``main``. Tests
    # and future callers may invoke this helper directly; none may revive the
    # unsafe directory-derived lock path by omitting the exact shipped pack.
    validate_pin_args(args)
    record_path = evidence_dir / "PIN_EMBED_RECORD.json"
    cmd = [
        sys.executable, str(EMBED_TOOL), "embed",
        "--tree", str(wt),
        "--pubkey-file", str(args.embed_pins_pubkey),
        "--obfkey-file", str(args.embed_pins_obfkey),
        "--rulepack-version", args.embed_pins_rulepack_version,
        "--engine-build-id", args.embed_pins_build_id,
        "--rulepack", str(args.embed_pins_rulepack),
        "--record", str(record_path),
    ]
    print(f"[f0-counted] embedding build pins into {wt} (PRE-COMPILE) ...",
          flush=True)
    proc = _run(cmd, timeout=600)
    if proc.returncode != 0:
        _die(
            "pin embedding failed — refusing to compile an artifact whose pins "
            f"are unknown:\n{_tail(proc.stdout + proc.stderr)}"
        )

    status_proc = _run(["git", "-C", wt, "status", "--porcelain"])
    if status_proc.returncode != 0:
        _die(
            "git status failed after pin embedding; cleanliness is unproven: "
            f"{_tail(status_proc.stderr, 1000)}"
        )
    status = status_proc.stdout
    dirty = [ln for ln in status.splitlines() if ln.strip()]
    expected = f" M {PIN_TARGET_REL}"
    if dirty != [expected]:
        _die(
            "after pin embedding the worktree must differ in EXACTLY "
            f"{PIN_TARGET_REL!r}; git reports:\n" + "\n".join(dirty)
        )
    numstat_proc = _run(
        ["git", "-C", wt, "diff", "--numstat", "--", PIN_TARGET_REL]
    )
    if numstat_proc.returncode != 0:
        _die(
            "git diff --numstat failed after pin embedding; mutation scope is "
            f"unproven: {_tail(numstat_proc.stderr, 1000)}"
        )
    numstat = numstat_proc.stdout.strip()
    if tuple(numstat.split("\t")) != PIN_EXPECTED_NUMSTAT:
        _die(
            f"pin embedding changed {numstat!r}, expected "
            f"{'/'.join(PIN_EXPECTED_NUMSTAT[:2])} lines in {PIN_TARGET_REL} — "
            "the embedder's blast radius moved; abort rather than compile it"
        )

    record = json.loads(record_path.read_text(encoding="utf-8"))
    print(
        f"[f0-counted] pins embedded: signer_key_id={record['signer_key_id']} "
        f"lock_digest={record['pinned_lock_digest'][:12]} "
        f"rulepack_version={record['rulepack_version']}"
    )
    return {
        "embedded": True,
        "record_path": str(record_path),
        "porcelain": dirty,
        "numstat": numstat,
        # Public integrity material only — mirrors the embedder's own split
        # (the obfuscation key is represented by its digest, never its value).
        "signer_key_id": record["signer_key_id"],
        "trust_root_digest": record["trust_root_digest"],
        "pinned_lock_digest": record["pinned_lock_digest"],
        "rulepack_version": record["rulepack_version"],
        "engine_build_id": record["engine_build_id"],
        "obfuscation_key_digest": record["obfuscation_key_digest"],
        "embedded_target_sha256": record["embedded_target_sha256"],
    }


def embed_production_identity(
    wt: Path,
    args: argparse.Namespace,
    evidence_dir: Path,
    full_sha: str,
) -> dict[str, Any]:
    """Stamp production identity after pins and assert the combined window."""
    contract = validate_production_identity_contract(wt, args, full_sha)
    if contract is None:  # Defensive: this helper is production-only.
        _die("production identity embed requested without protected build inputs")

    record_path = evidence_dir / "BUILD_IDENTITY_EMBED_RECORD.json"
    cmd = [
        sys.executable,
        str(BUILD_IDENTITY_TOOL),
        "embed",
        "--tree",
        str(wt),
        "--engine-version",
        contract["engine_version"],
        "--engine-commit",
        contract["engine_commit"],
        "--artifact-input-lock-sha256",
        contract["artifact_input_lock_file_sha256"],
        "--record",
        str(record_path),
    ]
    print(
        f"[f0-counted] embedding production identity into {wt} "
        "(PRE-COMPILE, after pins) ...",
        flush=True,
    )
    proc = _run(cmd, timeout=600)
    if proc.returncode != 0:
        _die(
            "production identity embedding failed — refusing to compile an "
            f"unstamped artifact:\n{_tail(proc.stdout + proc.stderr)}"
        )

    status_proc = _run(["git", "-C", wt, "status", "--porcelain"])
    if status_proc.returncode != 0:
        _die(
            "git status failed after production identity embedding; "
            f"cleanliness is unproven: {_tail(status_proc.stderr, 1000)}"
        )
    status = status_proc.stdout
    dirty = [ln for ln in status.splitlines() if ln.strip()]
    expected_dirty = {
        f" M {PIN_TARGET_REL}",
        f" M {BUILD_IDENTITY_TARGET_REL}",
    }
    if len(dirty) != 2 or set(dirty) != expected_dirty:
        _die(
            "after protected production stamping the worktree must differ in "
            f"EXACTLY {PIN_TARGET_REL!r} and {BUILD_IDENTITY_TARGET_REL!r}; "
            "git reports:\n" + "\n".join(dirty)
        )

    numstat_proc = _run(
        [
            "git",
            "-C",
            wt,
            "diff",
            "--numstat",
            "--",
            PIN_TARGET_REL,
            BUILD_IDENTITY_TARGET_REL,
        ]
    )
    if numstat_proc.returncode != 0:
        _die(
            "git diff --numstat failed after production identity embedding; "
            f"mutation scope is unproven: {_tail(numstat_proc.stderr, 1000)}"
        )
    numstat_out = numstat_proc.stdout.strip()
    numstat_rows = {
        tuple(line.split("\t")) for line in numstat_out.splitlines() if line
    }
    expected_numstat = {PIN_EXPECTED_NUMSTAT, IDENTITY_EXPECTED_NUMSTAT}
    if numstat_rows != expected_numstat:
        _die(
            "protected production stamping changed an unexpected line window; "
            f"got {sorted(numstat_rows)!r}, expected "
            f"{sorted(expected_numstat)!r}"
        )

    try:
        record = json.loads(record_path.read_text(encoding="utf-8"))
    except (OSError, ValueError) as exc:
        _die(f"production identity record is unreadable: {exc}")
    expected_values = {
        "IS_PRODUCTION_BUILD": True,
        "ENGINE_VERSION": contract["engine_version"],
        "ENGINE_COMMIT": contract["engine_commit"],
        "ARTIFACT_FAMILY_ID": contract["artifact_family_id"],
        "ARTIFACT_INPUT_LOCK_SHA256": contract[
            "artifact_input_lock_file_sha256"
        ],
    }
    if (
        record.get("record") != "BUILD_IDENTITY_EMBED_RECORD"
        or record.get("schema_version") != 2
        or record.get("binding_kind")
        != "EXACT_ARTIFACT_INPUT_LOCK_FILE_SHA256"
        or record.get("target") != BUILD_IDENTITY_TARGET_REL
        or record.get("values") != expected_values
    ):
        _die(
            "production identity record is not the exact five-field post-lock "
            "contract"
        )

    post_lock_payload = {
        "candidate_only": True,
        "counted": True,
        "target": contract["production_target"],
        "replica": contract["production_replica"],
        "invocation_id": contract["production_invocation_id"],
        "builder_id": contract["production_builder_id"],
        "runner_attestation_sha256": contract["runner_attestation_sha256"],
        "artifact_input_lock": {
            "file_sha256": contract["artifact_input_lock_file_sha256"],
            "payload_sha256": contract["artifact_input_lock_payload_sha256"],
            "artifact_source_commit": contract["engine_commit"],
        },
        "artifact_family_id": contract["artifact_family_id"],
        "source_date_epoch": contract["source_date_epoch"],
        "artifact_version": contract["engine_version"],
        "engine_build_id": contract["expected_engine_build_id"],
        "build_version": contract["production_output_build_version"],
        "values": expected_values,
        "source": {
            "path": BUILD_IDENTITY_TARGET_REL,
            "sha256": record.get("after_sha256"),
        },
    }
    post_lock_output = {
        "payload": post_lock_payload,
        "payload_sha256": _canonical_payload_sha256(post_lock_payload),
    }

    print(
        "[f0-counted] production identity embedded: "
        f"version={contract['engine_version']} "
        f"commit={contract['engine_commit'][:12]} "
        f"family={contract['artifact_family_id'][:20]}…"
    )
    return {
        "embedded": True,
        "record_path": str(record_path),
        "porcelain": dirty,
        "numstat": sorted("\t".join(row) for row in numstat_rows),
        "target": record.get("target"),
        "record": record.get("record"),
        "schema_version": record.get("schema_version"),
        "binding_kind": record.get("binding_kind"),
        "before_sha256": record.get("before_sha256"),
        "after_sha256": record.get("after_sha256"),
        "values": expected_values,
        "contract": contract,
        "post_lock_output": post_lock_output,
    }


def embed_prefreeze_identity(
    wt: Path,
    args: argparse.Namespace,
    evidence_dir: Path,
    full_sha: str,
) -> dict[str, Any]:
    """Stamp the D-30 pre-freeze 3-sentinel identity after pins.

    Mirrors :func:`embed_production_identity`'s window discipline but calls
    the embedder's dedicated ``embed-pre-freeze`` mode: only
    ``IS_PRODUCTION_BUILD`` / ``ENGINE_VERSION`` / ``ENGINE_COMMIT`` change
    (3 lines); the lock-derived sentinels keep their dev anchors, and the
    returned receipt carries NO post-freeze key anywhere — the lock validator
    rejects the whole F0 report otherwise.
    """
    contract = validate_prefreeze_release_contract(wt, args, full_sha)

    record_path = evidence_dir / "BUILD_IDENTITY_EMBED_RECORD.json"
    cmd = [
        sys.executable,
        str(BUILD_IDENTITY_TOOL),
        "embed-pre-freeze",
        "--tree",
        str(wt),
        "--engine-version",
        contract["engine_version"],
        "--engine-commit",
        contract["engine_commit"],
        "--record",
        str(record_path),
    ]
    print(
        f"[f0-counted] embedding PRE-FREEZE release identity into {wt} "
        "(PRE-COMPILE, after pins; 3 sentinels only) ...",
        flush=True,
    )
    proc = _run(cmd, timeout=600)
    if proc.returncode != 0:
        _die(
            "pre-freeze identity embedding failed — refusing to compile an "
            f"unstamped artifact:\n{_tail(proc.stdout + proc.stderr)}"
        )

    status_proc = _run(["git", "-C", wt, "status", "--porcelain"])
    if status_proc.returncode != 0:
        _die(
            "git status failed after pre-freeze identity embedding; "
            f"cleanliness is unproven: {_tail(status_proc.stderr, 1000)}"
        )
    dirty = [ln for ln in status_proc.stdout.splitlines() if ln.strip()]
    expected_dirty = {
        f" M {PIN_TARGET_REL}",
        f" M {BUILD_IDENTITY_TARGET_REL}",
    }
    if len(dirty) != 2 or set(dirty) != expected_dirty:
        _die(
            "after pre-freeze release stamping the worktree must differ in "
            f"EXACTLY {PIN_TARGET_REL!r} and {BUILD_IDENTITY_TARGET_REL!r}; "
            "git reports:\n" + "\n".join(dirty)
        )

    numstat_proc = _run(
        [
            "git",
            "-C",
            wt,
            "diff",
            "--numstat",
            "--",
            PIN_TARGET_REL,
            BUILD_IDENTITY_TARGET_REL,
        ]
    )
    if numstat_proc.returncode != 0:
        _die(
            "git diff --numstat failed after pre-freeze identity embedding; "
            f"mutation scope is unproven: {_tail(numstat_proc.stderr, 1000)}"
        )
    numstat_rows = {
        tuple(line.split("\t"))
        for line in numstat_proc.stdout.strip().splitlines()
        if line
    }
    expected_numstat = {PIN_EXPECTED_NUMSTAT, PRE_FREEZE_IDENTITY_EXPECTED_NUMSTAT}
    if numstat_rows != expected_numstat:
        _die(
            "pre-freeze release stamping changed an unexpected line window; "
            f"got {sorted(numstat_rows)!r}, expected "
            f"{sorted(expected_numstat)!r}"
        )

    try:
        record = json.loads(record_path.read_text(encoding="utf-8"))
    except (OSError, ValueError) as exc:
        _die(f"pre-freeze identity record is unreadable: {exc}")
    expected_values = {
        "IS_PRODUCTION_BUILD": True,
        "ENGINE_VERSION": contract["engine_version"],
        "ENGINE_COMMIT": contract["engine_commit"],
    }
    if (
        record.get("record") != "BUILD_IDENTITY_EMBED_RECORD"
        or record.get("schema_version") != 2
        or record.get("binding_kind") != PRE_FREEZE_BINDING_KIND
        or record.get("target") != BUILD_IDENTITY_TARGET_REL
        or record.get("values") != expected_values
    ):
        _die(
            "pre-freeze identity record is not the exact three-field "
            "release contract"
        )

    print(
        "[f0-counted] pre-freeze release identity embedded: "
        f"version={contract['engine_version']} "
        f"commit={contract['engine_commit'][:12]} (no lock binding — "
        "pre-freeze by design)"
    )
    return {
        "embedded": True,
        "tier": PRE_FREEZE_TIER,
        "record_path": str(record_path),
        "porcelain": dirty,
        "numstat": sorted("\t".join(row) for row in numstat_rows),
        "target": record.get("target"),
        "record": record.get("record"),
        "schema_version": record.get("schema_version"),
        "binding_kind": record.get("binding_kind"),
        "before_sha256": record.get("before_sha256"),
        "after_sha256": record.get("after_sha256"),
        "values": expected_values,
        "contract": contract,
    }


def restore_build_pins(wt: Path) -> dict[str, Any]:
    """Undo the pin stamp so the postflight cleanliness proof is unmodified."""
    res = _run(["git", "-C", wt, "checkout", "--", PIN_TARGET_REL])
    status_proc = _run(["git", "-C", wt, "status", "--porcelain"])
    status = status_proc.stdout
    out = {
        "restored": res.returncode == 0,
        "rc": res.returncode,
        "restore_stderr_tail": _tail(res.stderr, 1000),
        "clean_after_restore": status_proc.returncode == 0 and not status.strip(),
        "status_rc": status_proc.returncode,
        "status_stderr_tail": _tail(status_proc.stderr, 1000),
        "status_tail": _tail(status, 1000),
    }
    if not out["restored"] or not out["clean_after_restore"]:
        # Not fatal on its own — postflight_worktree turns a dirty tree into a
        # recorded FAIL — but say it loudly, because a leftover stamp would
        # make the NEXT run's preflight refuse.
        print(
            f"[f0-counted] WARNING: pin restore incomplete ({out}); "
            f"run: git -C {wt} checkout -- {PIN_TARGET_REL}",
            file=sys.stderr,
        )
    return out


def restore_protected_build_inputs(wt: Path) -> dict[str, Any]:
    """Restore both temporary production stamps before clean postflight."""
    targets = [PIN_TARGET_REL, BUILD_IDENTITY_TARGET_REL]
    # Restore independently: if a malformed/stale pinned worktree is missing
    # one target, git rejects a combined pathspec without restoring the other.
    # Per-target checkout still cleans every target that does exist.
    restore_results = {
        target: _run(["git", "-C", wt, "checkout", "--", target])
        for target in targets
    }
    restore_rc = {
        target: result.returncode for target, result in restore_results.items()
    }
    restore_stderr = {
        target: _tail(result.stderr, 1000)
        for target, result in restore_results.items()
    }
    status_proc = _run(["git", "-C", wt, "status", "--porcelain"])
    status = status_proc.stdout
    out = {
        "restored": all(rc == 0 for rc in restore_rc.values()),
        "rc_by_target": restore_rc,
        "restore_stderr_tail_by_target": restore_stderr,
        "targets": targets,
        "clean_after_restore": status_proc.returncode == 0 and not status.strip(),
        "status_rc": status_proc.returncode,
        "status_stderr_tail": _tail(status_proc.stderr, 1000),
        "status_tail": _tail(status, 1000),
    }
    if not out["restored"] or not out["clean_after_restore"]:
        print(
            f"[f0-counted] WARNING: protected input restore incomplete ({out}); "
            f"run: git -C {wt} checkout -- {' '.join(targets)}",
            file=sys.stderr,
        )
    return out


def pin_self_check(
    lib_dir: Path, record_path: Path, python: Path
) -> dict[str, Any]:
    """Requirement (d): assert the BUILT artifact reports the pins we embedded.

    Runs against the compiled lib with an interpreter that has the runtime
    dependencies, so a pin that never reached the `.so` is caught here at the
    factory instead of at a customer's fail-closed resolver.
    """
    cmd = [
        sys.executable, str(EMBED_TOOL), "self-check",
        "--lib", str(lib_dir),
        "--expect-record", str(record_path),
        "--python", str(python),
    ]
    proc = _run(cmd, timeout=900)
    ok = proc.returncode == 0
    print(f"[f0-counted] pin self-check: {'PASS' if ok else 'FAIL'}")
    return {
        "ok": ok,
        "rc": proc.returncode,
        "lib_dir": str(lib_dir),
        "stdout_tail": _tail(proc.stdout, 2000),
        "stderr_tail": _tail(proc.stderr, 2000),
    }


def production_identity_self_check(
    lib_dir: Path,
    python: Path,
    engine_version: str,
    engine_commit: str,
    artifact_input_lock_file_sha256: str,
) -> dict[str, Any]:
    """Prove the compiled ``_build_info`` carries the production identity."""
    lock_file_sha256 = _validate_frozen_lock_file_sha256(
        artifact_input_lock_file_sha256
    )
    artifact_family_id = _artifact_family_id(lock_file_sha256)
    probe = r'''\
import importlib
import json
import os
import sys

lib = os.path.realpath(sys.argv[1])
expected_version = sys.argv[2]
expected_commit = sys.argv[3]
expected_family = sys.argv[4]
expected_lock_sha256 = sys.argv[5]
sys.path.insert(0, lib)
module = importlib.import_module("metricguard.core._build_info")
origin = os.path.realpath(getattr(module, "__file__", "") or "")
observed = {
    "IS_PRODUCTION_BUILD": getattr(module, "IS_PRODUCTION_BUILD", None),
    "ENGINE_VERSION": getattr(module, "ENGINE_VERSION", None),
    "ENGINE_COMMIT": getattr(module, "ENGINE_COMMIT", None),
    "ARTIFACT_FAMILY_ID": getattr(module, "ARTIFACT_FAMILY_ID", None),
    "ARTIFACT_INPUT_LOCK_SHA256": getattr(
        module, "ARTIFACT_INPUT_LOCK_SHA256", None
    ),
}
problems = []
if not (origin.startswith(lib + os.sep) and origin.endswith(".so")):
    problems.append("_build_info did not resolve to a compiled .so under the lib")
if observed["IS_PRODUCTION_BUILD"] is not True:
    problems.append("IS_PRODUCTION_BUILD is not exactly true")
if observed["ENGINE_VERSION"] != expected_version:
    problems.append("ENGINE_VERSION mismatch")
if observed["ENGINE_COMMIT"] != expected_commit:
    problems.append("ENGINE_COMMIT mismatch")
if observed["ARTIFACT_FAMILY_ID"] != expected_family:
    problems.append("ARTIFACT_FAMILY_ID mismatch")
if observed["ARTIFACT_INPUT_LOCK_SHA256"] != expected_lock_sha256:
    problems.append("ARTIFACT_INPUT_LOCK_SHA256 mismatch")
print(json.dumps({"ok": not problems, "origin": origin,
                  "observed": observed, "problems": problems}, sort_keys=True))
raise SystemExit(0 if not problems else 1)
'''
    cmd = [
        str(python),
        "-I",
        "-c",
        probe,
        str(lib_dir),
        engine_version,
        engine_commit,
        artifact_family_id,
        lock_file_sha256,
    ]
    proc = _run(cmd, env=_scrubbed_env(), timeout=900)
    observed: dict[str, Any] | None = None
    for line in reversed(proc.stdout.splitlines()):
        try:
            candidate = json.loads(line)
        except ValueError:
            continue
        if isinstance(candidate, dict) and "ok" in candidate:
            observed = candidate
            break
    ok = proc.returncode == 0 and observed is not None and observed.get("ok") is True
    print(f"[f0-counted] production identity self-check: {'PASS' if ok else 'FAIL'}")
    return {
        "ok": ok,
        "rc": proc.returncode,
        "lib_dir": str(lib_dir),
        "expected": {
            "IS_PRODUCTION_BUILD": True,
            "ENGINE_VERSION": engine_version,
            "ENGINE_COMMIT": engine_commit,
            "ARTIFACT_FAMILY_ID": artifact_family_id,
            "ARTIFACT_INPUT_LOCK_SHA256": lock_file_sha256,
        },
        "observed": observed,
        "stdout_tail": _tail(proc.stdout, 2000),
        "stderr_tail": _tail(proc.stderr, 2000),
    }


def prefreeze_identity_self_check(
    lib_dir: Path,
    python: Path,
    engine_version: str,
    engine_commit: str,
) -> dict[str, Any]:
    """Prove the compiled ``_build_info`` carries the PRE-freeze identity.

    D-30 audit condition: this is a NEW dedicated function — it never
    branches or relaxes :func:`production_identity_self_check`, which stays
    the post-freeze 5-sentinel check. Beyond the three release sentinels it
    also proves the two lock-derived sentinels are still the dev anchors
    (empty), i.e. that nothing post-freeze leaked into a pre-freeze build.
    The probe deliberately never uses the post-freeze sentinel names as JSON
    keys: the lock validator rejects any report containing those keys.
    """
    probe = r'''\
import importlib
import json
import os
import sys

lib = os.path.realpath(sys.argv[1])
expected_version = sys.argv[2]
expected_commit = sys.argv[3]
sys.path.insert(0, lib)
module = importlib.import_module("metricguard.core._build_info")
origin = os.path.realpath(getattr(module, "__file__", "") or "")
observed = {
    "IS_PRODUCTION_BUILD": getattr(module, "IS_PRODUCTION_BUILD", None),
    "ENGINE_VERSION": getattr(module, "ENGINE_VERSION", None),
    "ENGINE_COMMIT": getattr(module, "ENGINE_COMMIT", None),
}
lock_derived_family = getattr(module, "ARTIFACT_FAMILY_ID", None)
lock_derived_sha = getattr(module, "ARTIFACT_INPUT_LOCK_SHA256", None)
problems = []
if not (origin.startswith(lib + os.sep) and origin.endswith(".so")):
    problems.append("_build_info did not resolve to a compiled .so under the lib")
if observed["IS_PRODUCTION_BUILD"] is not True:
    problems.append("IS_PRODUCTION_BUILD is not exactly true")
if observed["ENGINE_VERSION"] != expected_version:
    problems.append("ENGINE_VERSION mismatch")
if observed["ENGINE_COMMIT"] != expected_commit:
    problems.append("ENGINE_COMMIT mismatch")
if lock_derived_family != "" or lock_derived_sha != "":
    problems.append(
        "lock-derived sentinels are not dev anchors — a pre-freeze build "
        "must not carry any post-freeze identity"
    )
observed["lock_derived_sentinels_are_dev_anchors"] = (
    lock_derived_family == "" and lock_derived_sha == ""
)
print(json.dumps({"ok": not problems, "origin": origin,
                  "observed": observed, "problems": problems}, sort_keys=True))
raise SystemExit(0 if not problems else 1)
'''
    cmd = [
        str(python),
        "-I",
        "-c",
        probe,
        str(lib_dir),
        engine_version,
        engine_commit,
    ]
    proc = _run(cmd, env=_scrubbed_env(), timeout=900)
    observed: dict[str, Any] | None = None
    for line in reversed(proc.stdout.splitlines()):
        try:
            candidate = json.loads(line)
        except ValueError:
            continue
        if isinstance(candidate, dict) and "ok" in candidate:
            observed = candidate
            break
    ok = proc.returncode == 0 and observed is not None and observed.get("ok") is True
    print(
        f"[f0-counted] pre-freeze identity self-check: {'PASS' if ok else 'FAIL'}"
    )
    return {
        "ok": ok,
        "rc": proc.returncode,
        "tier": PRE_FREEZE_TIER,
        "lib_dir": str(lib_dir),
        "expected": {
            "IS_PRODUCTION_BUILD": True,
            "ENGINE_VERSION": engine_version,
            "ENGINE_COMMIT": engine_commit,
            "lock_derived_sentinels_are_dev_anchors": True,
        },
        "observed": observed,
        "stdout_tail": _tail(proc.stdout, 2000),
        "stderr_tail": _tail(proc.stderr, 2000),
    }


# --------------------------------------------------------------------------- #
# Phase B — full-surface manifest (derived, never hardcoded)
# --------------------------------------------------------------------------- #
def derive_manifest(
    wt: Path, full_sha: str, args: argparse.Namespace
) -> tuple[dict[str, Any], list[str], list[str]]:
    ls = _run(["git", "-C", wt, "ls-files", "--", "metricguard"])
    if ls.returncode != 0:
        _die(f"git ls-files failed: {ls.stderr.strip()}")
    tracked = [line.strip() for line in ls.stdout.splitlines() if line.strip()]
    py_files = sorted(p for p in tracked if p.endswith(".py"))

    entries: list[dict[str, Any]] = []
    total_lines = 0
    for rel in py_files:
        data = (wt / rel).read_bytes()
        lines = data.count(b"\n") + (1 if data and not data.endswith(b"\n") else 0)
        total_lines += lines
        entries.append(
            {
                "module": _module_from_path(rel),
                "path": rel,
                "lines": lines,
                "sha256": _sha256_bytes(data),
            }
        )

    manifest = {
        "_comment": (
            "FULL compile-surface manifest for the COUNTED F0 run — derived at the "
            "pinned worktree via `git ls-files -- metricguard` (*.py), NOT a "
            "hardcoded list. Schema is compatible with scripts/factory/"
            "f0_hazard_sweep.py (compiled_modules[].module/.path)."
        ),
        "generated_utc": _utc_now(),
        "pinned_sha": full_sha,
        "worktree": str(wt),
        "file_count": len(entries),
        "total_lines": total_lines,
        "compiled_modules": entries,
    }

    problems: list[str] = []
    if len(entries) != args.expect_file_count:
        problems.append(
            f"MANIFEST: derived {len(entries)} tracked .py files, expected "
            f"{args.expect_file_count} (census_20260720). Pass --expect-file-count "
            f"only with an explicit ruling."
        )
    return manifest, tracked, problems


def derive_manifest_from_git(
    repo_root: Path, full_sha: str, args: argparse.Namespace
) -> tuple[dict[str, Any], list[str]]:
    """--estimate-only manifest derivation via git plumbing (ls-tree + show)
    against the pinned SHA — requires NO worktree and writes NOTHING (the
    estimate path must be fully read-only; v1 created the worktree, the
    workdir and the evidence manifest even under --estimate-only)."""
    ls = _run(
        ["git", "-C", repo_root, "ls-tree", "-r", "--name-only", full_sha,
         "--", "metricguard"]
    )
    if ls.returncode != 0:
        _die(f"git ls-tree failed: {ls.stderr.strip()}")
    py_files = sorted(
        p.strip() for p in ls.stdout.splitlines()
        if p.strip().endswith(".py")
    )
    entries: list[dict[str, Any]] = []
    total_lines = 0
    for rel in py_files:
        show = subprocess.run(  # bytes-exact (no text decode) for sha256
            ["git", "-C", str(repo_root), "show", f"{full_sha}:{rel}"],
            capture_output=True,
            check=False,
        )
        if show.returncode != 0:
            _die(f"git show {full_sha}:{rel} failed")
        data = show.stdout
        lines = data.count(b"\n") + (1 if data and not data.endswith(b"\n") else 0)
        total_lines += lines
        entries.append(
            {
                "module": _module_from_path(rel),
                "path": rel,
                "lines": lines,
                "sha256": _sha256_bytes(data),
            }
        )
    manifest = {
        "pinned_sha": full_sha,
        "file_count": len(entries),
        "total_lines": total_lines,
        "compiled_modules": entries,
    }
    problems: list[str] = []
    if len(entries) != args.expect_file_count:
        problems.append(
            f"MANIFEST: derived {len(entries)} tracked .py files at {full_sha[:12]}, "
            f"expected {args.expect_file_count}"
        )
    return manifest, problems


# --------------------------------------------------------------------------- #
# Phase B2 — time-budget estimate (printed upfront; --estimate-only exits)
# --------------------------------------------------------------------------- #
def estimate_module_sec(module: str, lines: int, args: argparse.Namespace) -> float:
    if module in KNOWN_COST_SEC:
        return KNOWN_COST_SEC[module]
    if module == SIGNAL_CLASSIFIER_MODULE:
        return args.est_signal_classifier_min * 60.0
    return max(MIN_MODULE_SEC, lines * args.est_sec_per_line)


def build_estimate(
    selected: list[dict[str, Any]], versions: list[str], args: argparse.Namespace
) -> dict[str, Any]:
    est_map = {
        e["module"]: estimate_module_sec(e["module"], e["lines"], args)
        for e in selected
    }
    serial = sum(est_map.values())
    # LPT greedy over --jobs bins → per-version pool makespan.
    bins = [0.0] * max(1, args.jobs)
    for cost in sorted(est_map.values(), reverse=True):
        bins[bins.index(min(bins))] += cost
    makespan = max(bins) if bins else 0.0

    n_mod = len(selected)
    per_version_overhead = 240.0 + 60.0  # venv+deps install, abi3 audit
    smoke_sec = n_mod * len(ALL_VERSIONS) * 1.5  # per build version
    fixed_overhead = 120.0 + 60.0  # breakpoints, hazard census
    total = (
        len(versions) * (makespan + per_version_overhead + smoke_sec) + fixed_overhead
    )
    return {
        "model": {
            "known_cost_sec": KNOWN_COST_SEC,
            "signal_classifier_est_min_TBD": args.est_signal_classifier_min,
            "fallback_sec_per_line": args.est_sec_per_line,
            "jobs": args.jobs,
        },
        "per_module_sec": {k: round(v, 1) for k, v in est_map.items()},
        "per_version_serial_sec": round(serial, 1),
        "per_version_pool_makespan_sec": round(makespan, 1),
        "per_version_smoke_sec": round(smoke_sec, 1),
        "versions": versions,
        "grand_total_sec": round(total, 1),
        "grand_total_hours": round(total / 3600.0, 2),
    }


def print_estimate(est: dict[str, Any]) -> None:
    print("[f0-counted] ---- TIME-BUDGET ESTIMATE (rehearsal cost model) ----")
    print(
        f"[f0-counted] per-version: serial={est['per_version_serial_sec'] / 60:.1f} min, "
        f"pool(jobs={est['model']['jobs']}) makespan="
        f"{est['per_version_pool_makespan_sec'] / 60:.1f} min "
        f"(floor = heaviest module; cli.py measured 53.6 min)"
    )
    print(
        f"[f0-counted] versions={est['versions']} → grand total ≈ "
        f"{est['grand_total_hours']:.2f} h (incl. venv/deps, smoke, audits)"
    )
    print(
        "[f0-counted] NOTE: signal_classifier cost is a TBD estimate "
        f"({est['model']['signal_classifier_est_min_TBD']:.0f} min via "
        "--est-signal-classifier-min); if it proves pathological like cli.py "
        "(~220 ms/line → ~2.2 h) each version's makespan follows it."
    )


# --------------------------------------------------------------------------- #
# Phase A2 — toolchain venvs
# --------------------------------------------------------------------------- #
def _pip_install(
    uv: str | None, venv_py: Path, install_args: list[str], timeout: float = 1800.0
) -> subprocess.CompletedProcess[str]:
    if uv:
        cmd = [uv, "pip", "install", "--python", str(venv_py), *install_args]
    else:
        cmd = [str(venv_py), "-m", "pip", "install", "--quiet", *install_args]
    return _run(cmd, env=_scrubbed_env(), timeout=timeout)


def _pip_uninstall(
    uv: str | None, venv_py: Path, names: list[str], timeout: float = 600.0
) -> subprocess.CompletedProcess[str]:
    if uv:
        cmd = [uv, "pip", "uninstall", "--python", str(venv_py), *names]
    else:
        cmd = [str(venv_py), "-m", "pip", "uninstall", "-y", "-q", *names]
    return _run(cmd, env=_scrubbed_env(), timeout=timeout)


def _project_dependencies(
    wt: Path, args: argparse.Namespace
) -> list[str] | None:
    """Statically derive the smoke-venv dependency set from the worktree's
    pyproject.toml: [project.dependencies] plus any --smoke-deps-extra extras.
    Self-referential extra specs (e.g. pro = ["metricguard[semgrep,...]"])
    are expanded recursively — the package itself must NEVER be installed
    (neither from the worktree nor from an index). Returns None when not
    statically derivable (dynamic metadata / parse failure); the caller then
    falls back to install-worktree-then-uninstall, which yields the identical
    dependency closure."""
    try:
        import tomllib
        data = tomllib.loads((wt / "pyproject.toml").read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return None
    project = data.get("project") or {}
    if "dependencies" in (project.get("dynamic") or []):
        return None
    deps = project.get("dependencies")
    if not isinstance(deps, list) or not all(isinstance(d, str) for d in deps):
        return None
    extras_map = project.get("optional-dependencies") or {}
    self_name = str(project.get("name") or "").lower().replace("_", "-")

    def _expand(extra: str, seen: set[str]) -> list[str]:
        if extra in seen:
            return []
        seen.add(extra)
        specs = extras_map.get(extra)
        if specs is None:
            _die(f"--smoke-deps-extra {extra!r} not in pyproject "
                 f"[project.optional-dependencies] {sorted(extras_map)}")
        acc: list[str] = []
        for spec in specs:
            if not isinstance(spec, str):
                continue  # unexpected shape — skip defensively
            m = re.match(r"\s*([A-Za-z0-9._-]+)\s*\[([^\]]+)\]", spec)
            if m and m.group(1).lower().replace("_", "-") == self_name:
                for sub in m.group(2).split(","):
                    acc.extend(_expand(sub.strip(), seen))
            else:
                acc.append(spec)
        return acc

    out = list(deps)
    seen: set[str] = set()
    for extra in args.smoke_deps_extra or []:
        out.extend(_expand(extra, seen))
    return out


def ensure_venv(
    ver: str,
    interp: str,
    workdir: Path,
    wt: Path,
    args: argparse.Namespace,
    uv: str | None,
) -> dict[str, Any]:
    info: dict[str, Any] = {"version": ver, "interpreter": interp, "ok": False}
    probe = _run([interp, "-c", "import sys; print('%d.%d' % sys.version_info[:2])"])
    if probe.returncode != 0:
        info["error"] = f"interpreter probe failed: {probe.stderr.strip()}"
        return info
    if probe.stdout.strip() != ver:
        info["error"] = f"interpreter is {probe.stdout.strip()}, expected {ver}"
        return info

    vdir = workdir / "venvs" / ver
    venv_py = vdir / "bin" / "python"
    if not venv_py.exists():
        if uv:
            created = _run([uv, "venv", "--python", interp, str(vdir)], timeout=300)
        else:
            created = _run([interp, "-m", "venv", str(vdir)], timeout=300)
        if created.returncode != 0 or not venv_py.exists():
            info["error"] = f"venv creation failed: {created.stderr.strip()}"
            return info

    req = wt / "factory" / "f0-toolchain-requirements.txt"
    if req.is_file():
        pin_args, info["pins_source"] = ["-r", str(req)], str(req)
    else:
        pin_args, info["pins_source"] = list(TOOLCHAIN_PINS), "builtin pins"
    pinned = _pip_install(uv, venv_py, pin_args)
    if pinned.returncode != 0:
        info["error"] = f"toolchain pin install failed: {_tail(pinned.stderr, 1500)}"
        return info

    if args.skip_dep_install:
        info["deps_install"] = "skipped (--skip-dep-install)"
    else:
        # DEFECT-1 FIX (v1 import-smoke shadowing): install ONLY the runtime
        # dependencies — never the metricguard package itself. v1 pip-installed
        # the worktree, which put the SOURCE .py tree into site-packages; it
        # shadowed the compiled-lib sys.path entry and all 147 smoke imports
        # "failed" with "resolved outside compiled lib or not a .so".
        dep_specs = _project_dependencies(wt, args)
        if dep_specs is not None:
            deps = _pip_install(uv, venv_py, dep_specs, timeout=2400)
            info["deps_mode"] = (
                f"deps-only: {len(dep_specs)} specs from pyproject "
                f"[project.dependencies]"
                + (f" + extras {sorted(set(args.smoke_deps_extra))}"
                   if args.smoke_deps_extra else "")
            )
        else:
            deps = _pip_install(uv, venv_py, [str(wt)], timeout=2400)
            info["deps_mode"] = (
                "fallback: pip install <worktree> then uninstall metricguard "
                "(pyproject deps not statically derivable)"
            )
        info["deps_install"] = (
            "ok" if deps.returncode == 0
            else f"FAILED: {_tail(deps.stderr, 1500)}"
        )
        # Belt-and-braces: purge ANY metricguard dist from the venv (also
        # cleans v1-contaminated venvs on --resume), then PROVE absence with
        # a find_spec probe (-I: no cwd/env sys.path entries). A harness
        # misconfiguration must fail the run as a DISTINCT HARNESS-ERROR
        # class — never masquerade as 147 per-module artifact failures.
        un = _pip_uninstall(uv, venv_py, ["metricguard"])
        info["pkg_uninstall_rc"] = un.returncode
        shadow = _run(
            [venv_py, "-I", "-c",
             "import importlib.util, sys; "
             "spec = importlib.util.find_spec('metricguard'); "
             "print(spec.origin if spec else 'ABSENT'); "
             "sys.exit(0 if spec is None else 1)"],
            env=_scrubbed_env(),
        )
        if shadow.returncode != 0:
            info["error"] = (
                "HARNESS-ERROR: metricguard still importable in the smoke venv "
                f"(origin: {shadow.stdout.strip() or shadow.stderr.strip()}) "
                "after uninstall — smoke would resolve a site-packages shadow, "
                "not the compiled lib"
            )
            return info
        info["metricguard_absent_in_venv"] = True

    versions = _run(
        [venv_py, "-c",
         "import sys, Cython, setuptools; "
         "print(sys.version.split()[0]); print(Cython.__version__); "
         "print(setuptools.__version__)"],
        env=_scrubbed_env(),
    )
    if versions.returncode == 0:
        py_v, cy_v, st_v = versions.stdout.split()[:3]
        info.update({"python": py_v, "cython": cy_v, "setuptools": st_v})
        if cy_v != "3.1.8":
            info["error"] = f"Cython {cy_v} != pinned 3.1.8"
            return info
    else:
        info["error"] = f"toolchain probe failed: {versions.stderr.strip()}"
        return info

    info["venv_python"] = str(venv_py)
    info["ok"] = True
    return info


# --------------------------------------------------------------------------- #
# Phase C — per-version build loop (pool capped at --jobs, resumable)
# --------------------------------------------------------------------------- #
def _build_signature(args: argparse.Namespace) -> str:
    # CACHE-KEY INVARIANT (--resume contract): the signature covers BUILD
    # inputs ONLY — build-driver source, Limited-API hex, --extra-cflag,
    # --reuse-c, toolchain pins. Smoke/audit/breakpoint HARNESS changes (e.g.
    # the v1.1 defect fixes) deliberately do NOT invalidate built modules:
    # combined with the per-module source sha256 + .so-exists check in
    # build_version(), a v2 re-run keeps every good .so cached and rebuilds
    # only failed/source-changed modules, while audits, smoke, breakpoints,
    # the fixture hook and the hazard census always re-run fresh.
    signature_inputs: dict[str, Any] = {
        "driver_sha": _sha256_bytes(BUILD_DRIVER_SRC.encode()),
        "limited_api": PY_LIMITED_API_HEX,
        "extra_cflags": sorted(args.extra_cflag),
        "reuse_c": bool(args.reuse_c),
        "pins": TOOLCHAIN_PINS,
        "production_target": getattr(args, "production_target", None),
        "macosx_deployment_target": getattr(
            args, "macosx_deployment_target", None
        ),
    }
    # Production provenance is also a cache boundary: replica B must never
    # relabel replica A's cached .so outputs. Keep the historical generic /
    # rehearsal signature byte-identical by omitting these keys when unset.
    if getattr(args, "production_builder_id", None) is not None:
        signature_inputs.update(
            {
                "production_replica": getattr(args, "production_replica", None),
                "production_builder_id": args.production_builder_id,
                "runner_attestation_sha256": getattr(
                    args, "runner_attestation_sha256", None
                ),
            }
        )
    payload = json.dumps(signature_inputs, sort_keys=True)
    return _sha256_bytes(payload.encode())


def write_drivers(driver_dir: Path) -> dict[str, Path]:
    driver_dir.mkdir(parents=True, exist_ok=True)
    paths = {
        "build": driver_dir / "f0_module_build.py",
        "smoke": driver_dir / "f0_import_smoke.py",
        "breakpoints": driver_dir / "f0_breakpoint_bootstrap.py",
    }
    paths["build"].write_text(BUILD_DRIVER_SRC, encoding="utf-8")
    paths["smoke"].write_text(SMOKE_DRIVER_SRC, encoding="utf-8")
    paths["breakpoints"].write_text(BREAKPOINT_BOOTSTRAP_SRC, encoding="utf-8")
    return paths


def build_version(
    ver: str,
    venv_py: Path,
    manifest: dict[str, Any],
    selected: list[dict[str, Any]],
    workdir: Path,
    wt: Path,
    drivers: dict[str, Path],
    args: argparse.Namespace,
    first_built_c_dir: Path | None,
    policy: dict[str, Any] | None = None,
) -> tuple[list[dict[str, Any]], Path]:
    vroot = workdir / f"v{ver}"
    c_dir = vroot / "c"
    lib_dir = vroot / "lib"
    temp_dir = vroot / "temp"
    logs_dir = vroot / "logs"
    results_dir = vroot / "results"
    for d in (c_dir, lib_dir, temp_dir, logs_dir, results_dir):
        d.mkdir(parents=True, exist_ok=True)
    # Pre-create every package dir in lib (avoids concurrent mkpath races).
    for entry in manifest["compiled_modules"]:
        (lib_dir / Path(entry["path"]).parent).mkdir(parents=True, exist_ok=True)

    if args.reuse_c and first_built_c_dir is not None and first_built_c_dir != c_dir:
        # Documented-safe reuse (Cython FAQ: generated C is portable across
        # supported Python versions); cythonize's up-to-date check then skips
        # regeneration in the driver.
        shutil.copytree(first_built_c_dir, c_dir, dirs_exist_ok=True)

    sig = _build_signature(args)
    state_path = vroot / "state.json"
    state: dict[str, Any] = {"build_sig": sig, "modules": {}}
    if state_path.is_file():
        try:
            prev = json.loads(state_path.read_text(encoding="utf-8"))
            if prev.get("build_sig") == sig:
                state = prev
        except ValueError:
            pass  # corrupt state → rebuild everything (fail-closed)

    est_map = {
        e["module"]: estimate_module_sec(e["module"], e["lines"], args)
        for e in selected
    }
    excluded = policy["excluded"] if policy else {}
    results: list[dict[str, Any]] = []
    jobs: list[dict[str, Any]] = []
    for entry in selected:
        if entry["module"] in excluded:
            # DEC-F0-001: policy-excluded — never compiled, ships interpreted.
            # Lib materialization (stale-.so removal + source copy) happens in
            # materialize_policy_modules(); cache keys stay untouched.
            results.append(
                {
                    "module": entry["module"],
                    "path": entry["path"],
                    "source_sha256": entry["sha256"],
                    "status": "interpreted-by-policy",
                    "policy_predicate": excluded[entry["module"]],
                    "policy_sha256": policy["sha256"] if policy else None,
                    "seconds": 0.0,
                }
            )
            continue
        cached = state["modules"].get(entry["module"])
        if cached and cached.get("source_sha256") == entry["sha256"]:
            so = vroot / cached.get("so", "")
            if so.is_file():
                results.append(
                    {
                        "module": entry["module"],
                        "path": entry["path"],
                        "source_sha256": entry["sha256"],
                        "status": "cached",
                        "so_path": str(so),
                        "c_sha256": cached.get("c_sha256"),
                        "seconds": 0.0,
                    }
                )
                continue
        jobs.append(entry)
    jobs.sort(key=lambda e: est_map[e["module"]], reverse=True)

    if args.postflight_only and jobs:
        # --postflight-only forbids compiling: anything not cached (and not
        # policy-excluded) is a recorded failure, never silently built.
        for entry in jobs:
            results.append(
                {
                    "module": entry["module"],
                    "path": entry["path"],
                    "source_sha256": entry["sha256"],
                    "status": "failed",
                    "error": "--postflight-only: module is not cached "
                             "(source changed, prior build failed, or .so "
                             "missing) and building is disabled",
                    "seconds": 0.0,
                }
            )
        jobs = []

    lock = threading.Lock()

    def _one(entry: dict[str, Any]) -> dict[str, Any]:
        module = entry["module"]
        log = logs_dir / f"{module}.log"
        jout = results_dir / f"{module}.json"
        cmd = [
            str(venv_py), str(drivers["build"]),
            "--name", module,
            "--source", entry["path"],
            "--c-dir", str(c_dir),
            "--lib-dir", str(lib_dir),
            "--temp-dir", str(temp_dir / module),
            "--json-out", str(jout),
            "--limited-api-hex", PY_LIMITED_API_HEX,
        ]
        for flag in args.extra_cflag:
            cmd += ["--extra-cflag", flag]
        rec: dict[str, Any] = {
            "module": module,
            "path": entry["path"],
            "source_sha256": entry["sha256"],
            "log": str(log),
        }
        t0 = time.perf_counter()
        timed_out = False
        try:
            with log.open("w", encoding="utf-8") as fh:
                proc = subprocess.run(
                    cmd,
                    cwd=str(wt),
                    env=_scrubbed_env(),
                    stdout=fh,
                    stderr=subprocess.STDOUT,
                    timeout=args.module_timeout_min * 60.0,
                    check=False,
                )
            rc = proc.returncode
        except subprocess.TimeoutExpired:
            rc, timed_out = -9, True
        rec["wall_seconds"] = round(time.perf_counter() - t0, 1)
        if jout.is_file():
            try:
                rec.update(json.loads(jout.read_text(encoding="utf-8")))
            except ValueError:
                rec["error"] = "driver JSON unreadable"
        rec["rc"] = rc
        if timed_out:
            rec["status"] = "timeout"
            rec["error"] = f"module build exceeded {args.module_timeout_min} min"
        elif rc == 0 and rec.get("ok"):
            rec["status"] = "ok"
        else:
            rec["status"] = "failed"
            rec.setdefault("error", f"driver rc={rc}; see log")
        if rec["status"] == "ok" and rec.get("so_path"):
            with lock:
                state["modules"][module] = {
                    "source_sha256": entry["sha256"],
                    "so": os.path.relpath(rec["so_path"], vroot),
                    "c_sha256": rec.get("c_sha256"),
                }
                tmp = state_path.with_suffix(".json.tmp")
                tmp.write_text(json.dumps(state, indent=1), encoding="utf-8")
                tmp.replace(state_path)
        done = sum(1 for r in results if r) + 1
        print(
            f"[f0-counted] [{ver}] {module}: {rec['status']} "
            f"({rec.get('seconds', rec['wall_seconds'])}s) [{done} recs]",
            flush=True,
        )
        return rec

    if jobs:
        with ThreadPoolExecutor(max_workers=max(1, args.jobs)) as pool:
            futures = [pool.submit(_one, entry) for entry in jobs]
            for fut in as_completed(futures):
                results.append(fut.result())

    results.sort(key=lambda r: r["module"])
    return results, c_dir


# --------------------------------------------------------------------------- #
# Phase D — data overlay + abi3 audit
# --------------------------------------------------------------------------- #
def overlay_data_files(wt: Path, tracked: list[str], lib_dir: Path) -> int:
    """Symlink every tracked non-.py file under metricguard/ into the compiled
    lib tree so __file__-relative data (rules yaml, SSA binaries, analyzers)
    resolves next to the .so files, matching a shipped layout."""
    count = 0
    for rel in tracked:
        if rel.endswith(".py"):
            continue
        dst = lib_dir / rel
        if dst.exists() or dst.is_symlink():
            continue
        dst.parent.mkdir(parents=True, exist_ok=True)
        os.symlink((wt / rel).resolve(), dst)
        count += 1
    return count


def ensure_abi3audit(
    workdir: Path, interp: str, uv: str | None, args: argparse.Namespace
) -> Path | None:
    if args.skip_abi3audit_install:
        return None
    vdir = workdir / "venvs" / "tools"
    audit_bin = vdir / "bin" / "abi3audit"
    if audit_bin.exists():
        return audit_bin
    if uv:
        _run([uv, "venv", "--python", interp, str(vdir)], timeout=300)
    else:
        _run([interp, "-m", "venv", str(vdir)], timeout=300)
    venv_py = vdir / "bin" / "python"
    if venv_py.exists():
        _pip_install(uv, venv_py, ["abi3audit"], timeout=600)
    return audit_bin if audit_bin.exists() else None


def _abi3audit_supports_assume(audit_bin: Path) -> bool:
    """Probe the INSTALLED abi3audit for --assume-minimum-abi3 (present in
    recent releases, e.g. 0.0.26) instead of pinning a version."""
    proc = _run([audit_bin, "--help"], timeout=60)
    return "--assume-minimum-abi3" in (proc.stdout + proc.stderr)


def _build_context_wheel(lib_dir: Path, dest_dir: Path) -> Path:
    """DEFECT-2 fallback: zip the built .so set into a minimal
    ``metricguard-0-cp311-abi3-<platform>.whl`` (WHEEL/METADATA/RECORD stubs)
    so abi3audit reads the spec-version context from the wheel tag. The wheel
    is audit-input ONLY — it is never installed and never ships."""
    import sysconfig
    import zipfile

    plat = sysconfig.get_platform().replace("-", "_").replace(".", "_")
    tag = f"{LIMITED_API_CP_TAG}-abi3-{plat}"
    dest_dir.mkdir(parents=True, exist_ok=True)
    whl = dest_dir / f"metricguard-0-{tag}.whl"
    dist_info = "metricguard-0.dist-info"
    records: list[str] = []
    with zipfile.ZipFile(whl, "w", zipfile.ZIP_DEFLATED) as zf:
        for so in sorted(lib_dir.rglob("*.so")):
            arc = so.relative_to(lib_dir).as_posix()
            zf.write(so, arc)
            records.append(f"{arc},,")
        zf.writestr(
            f"{dist_info}/METADATA",
            "Metadata-Version: 2.1\nName: metricguard\nVersion: 0\n",
        )
        zf.writestr(
            f"{dist_info}/WHEEL",
            "Wheel-Version: 1.0\nGenerator: f0_counted_run\n"
            f"Root-Is-Purelib: false\nTag: {tag}\n",
        )
        records += [f"{dist_info}/METADATA,,", f"{dist_info}/WHEEL,,",
                    f"{dist_info}/RECORD,,"]
        zf.writestr(f"{dist_info}/RECORD", "\n".join(records) + "\n")
    return whl


def _symbol_scan_fallback(so_paths: list[Path]) -> list[dict[str, Any]]:
    """Degraded audit: undefined-symbol scan via nm. Darwin prefixes one `_`
    to C symbols; after stripping it, any remaining `_Py*` (private C-API)
    symbol outside the stable-ABI allowlist is flagged."""
    violations: list[dict[str, Any]] = []
    for so in so_paths:
        proc = _run(["nm", "-gu", str(so)], timeout=120)
        if proc.returncode != 0:
            violations.append({"so": str(so), "error": "nm failed"})
            continue
        bad: set[str] = set()
        for token in proc.stdout.split():
            if not token.startswith("_"):
                continue
            core = token[1:]
            if core.startswith("_Py") and core not in STABLE_ABI_PRIVATE_ALLOW:
                bad.add(core)
        if bad:
            violations.append({"so": str(so), "symbols": sorted(bad)[:50]})
    return violations


def abi3_audit(
    ver: str,
    lib_dir: Path,
    audit_bin: Path | None,
    evidence_dir: Path,
    workdir: Path,
) -> dict[str, Any]:
    so_paths = sorted(lib_dir.rglob("*.so"))
    out: dict[str, Any] = {"version": ver, "so_count": len(so_paths)}
    misnamed = [str(p) for p in so_paths if not p.name.endswith(".abi3.so")]
    if misnamed:
        out["misnamed_not_abi3"] = misnamed

    if audit_bin is not None and so_paths:
        # DEFECT-2 FIX (v1 abi3audit bare-.so context): a bare .so carries no
        # wheel tag, so abi3audit assumed the OLDEST abi3 spec (3.2) and
        # reported every cp311-level stable-ABI member as a "version
        # mismatch" (v1: rc=1 with "1 ABI version mismatches and 0 ABI
        # violations" per file). Supply the cp311 context —
        # --assume-minimum-abi3 3.11 when the installed abi3audit has it,
        # else audit a minimal cp311-abi3-tagged temp wheel. A REAL ABI
        # violation still fails either way.
        if _abi3audit_supports_assume(audit_bin):
            cmd = [str(audit_bin), "--assume-minimum-abi3", LIMITED_API_DOTTED,
                   *[str(p) for p in so_paths]]
            out["context"] = f"--assume-minimum-abi3 {LIMITED_API_DOTTED}"
        else:
            wheel = _build_context_wheel(lib_dir, workdir / f"v{ver}" / "audit")
            cmd = [str(audit_bin), str(wheel)]
            out["context"] = f"temp wheel {wheel.name} (tag supplies context)"
        proc = _run(cmd, timeout=1800)
        report_file = evidence_dir / f"abi3_audit_{ver}.txt"
        report_file.write_text(
            f"CMD: {' '.join(cmd)}\n"
            f"CONTEXT: {out['context']} — bare .so files default to an "
            "assumed abi3 3.2 baseline (v1 harness defect)\n\n"
            + proc.stdout + "\n--- stderr ---\n" + proc.stderr,
            encoding="utf-8",
        )
        out.update(
            {
                "mode": "abi3audit",
                "rc": proc.returncode,
                "output_file": str(report_file),
                "ok": proc.returncode == 0 and not misnamed,
            }
        )
        return out

    violations = _symbol_scan_fallback(so_paths)
    report_file = evidence_dir / f"abi3_audit_{ver}.txt"
    report_file.write_text(
        "MODE: symbol_scan_fallback (abi3audit unavailable — heuristic; "
        "undefined `_Py*` private symbols outside the stable-ABI allowlist)\n"
        + json.dumps(violations, indent=1),
        encoding="utf-8",
    )
    out.update(
        {
            "mode": "symbol_scan_fallback",
            "violations": violations,
            "output_file": str(report_file),
            "ok": not violations and not misnamed,
        }
    )
    return out


# --------------------------------------------------------------------------- #
# Phase E — cross-interpreter import smoke (abi3 wheel promise)
# --------------------------------------------------------------------------- #
def _smoke_batch(
    smoke_py: Path,
    smoke_driver: Path,
    lib_dir: Path,
    names: list[str],
    args: argparse.Namespace,
    log_path: Path,
    interpreted: set[str] | None = None,
) -> dict[str, Any]:
    interp_args: list[str] = (
        ["--interpreted", ",".join(sorted(interpreted))] if interpreted else []
    )
    remaining = list(names)
    records: dict[str, dict[str, Any]] = {}
    rounds = 0
    with log_path.open("w", encoding="utf-8") as log:
        while remaining and rounds <= len(names) + 2:
            rounds += 1
            cmd = [str(smoke_py), str(smoke_driver), str(lib_dir),
                   *interp_args, *remaining]
            stdout, rc = "", None
            try:
                proc = subprocess.run(
                    cmd,
                    env=_scrubbed_env(),
                    capture_output=True,
                    text=True,
                    timeout=args.smoke_timeout_min * 60.0,
                    check=False,
                )
                stdout, rc = proc.stdout, proc.returncode
                log.write(proc.stderr)
            except subprocess.TimeoutExpired as exc:
                stdout = exc.stdout if isinstance(exc.stdout, str) else ""
                rc = "timeout"
            log.write(stdout)
            starting: str | None = None
            harness_error: str | None = None
            done = False
            for line in stdout.splitlines():
                try:
                    obj = json.loads(line)
                except ValueError:
                    continue
                if "_starting" in obj:
                    starting = obj["_starting"]
                elif "_harness_error" in obj:
                    harness_error = str(obj["_harness_error"])
                elif obj.get("_done"):
                    done = True
                elif "module" in obj:
                    records[obj["module"]] = obj
            if harness_error is not None:
                # Distinct HARNESS-ERROR class (v1.1): a resolution
                # misconfiguration is reported ONCE, never as per-module
                # artifact failures (v1 logged 147 bogus module failures).
                return {
                    "harness_error": harness_error,
                    "pass": 0,
                    "fail": 0,
                    "missing": [],
                    "failures": [],
                    "log": str(log_path),
                }
            if done:
                break
            crash_mod = starting or remaining[0]
            records[crash_mod] = {
                "module": crash_mod,
                "ok": False,
                "error": f"interpreter died during import (rc={rc})",
            }
            try:
                idx = remaining.index(crash_mod)
            except ValueError:
                break
            remaining = remaining[idx + 1:]
    failures = [r for r in records.values() if not r.get("ok")]
    return {
        "pass": sum(1 for r in records.values() if r.get("ok")),
        "fail": len(failures),
        "missing": sorted(set(names) - set(records)),
        "failures": sorted(failures, key=lambda r: r["module"])[:200],
        "log": str(log_path),
    }


def import_smoke(
    build_ver: str,
    lib_dir: Path,
    smoke_pythons: dict[str, Path],
    drivers: dict[str, Path],
    built_modules: list[str],
    args: argparse.Namespace,
    workdir: Path,
    interpreted_modules: list[str] | None = None,
) -> dict[str, Any]:
    names = sorted({_import_name(m) for m in built_modules})
    interpreted = {_import_name(m) for m in interpreted_modules or []}
    out: dict[str, Any] = {}
    for smoke_ver in ALL_VERSIONS:
        smoke_py = smoke_pythons.get(smoke_ver)
        if smoke_py is None:
            out[smoke_ver] = {"skipped": f"no venv for {smoke_ver} (partial run)"}
            continue
        log_path = workdir / f"v{build_ver}" / "logs" / f"smoke_under_{smoke_ver}.log"
        out[smoke_ver] = _smoke_batch(
            smoke_py, drivers["smoke"], lib_dir, names, args, log_path,
            interpreted=interpreted,
        )
    return out


# --------------------------------------------------------------------------- #
# Phase F — compiled breakpoint tests (MG_F0_EXPECT_COMPILED=1)
# --------------------------------------------------------------------------- #
def run_breakpoints(
    args: argparse.Namespace,
    wt: Path,
    repo_root: Path,
    lib_dir: Path,
    lib_version: str,
    drivers: dict[str, Path],
    workdir: Path,
) -> dict[str, Any]:
    bp_python = args.breakpoints_python or (repo_root / ".venv" / "bin" / "python")
    test_path = wt / "tests" / "factory" / "test_cython_f0_breakpoints.py"
    if not test_path.is_file():
        test_path = repo_root / "tests" / "factory" / "test_cython_f0_breakpoints.py"
    if not test_path.is_file():
        return {"rc": 2, "error": "test_cython_f0_breakpoints.py not found in "
                                  "worktree or repo", "ok": False}
    env = _scrubbed_env()
    env["MG_F0_EXPECT_COMPILED"] = "1"
    cmd = [
        str(bp_python), str(drivers["breakpoints"]),
        str(lib_dir), str(wt), "-q", str(test_path),
    ]
    log_path = workdir / f"v{lib_version}" / "logs" / "breakpoints.log"
    try:
        proc = subprocess.run(
            cmd, env=env, capture_output=True, text=True, timeout=1800, check=False
        )
        rc, output = proc.returncode, proc.stdout + proc.stderr
    except subprocess.TimeoutExpired:
        rc, output = -9, "breakpoint tests timed out (30 min)"
    log_path.write_text(output, encoding="utf-8")
    return {
        "cmd": " ".join(cmd),
        "lib_version": lib_version,
        "test_path": str(test_path),
        "rc": rc,
        "rc_semantics": {
            "4": "HARNESS (metricguard resolved outside the compiled lib)",
            "5": "ARTIFACT (compiled package import raised — see log)",
            "other": "pytest result",
        },
        "ok": rc == 0,
        "output_tail": _tail(output),
        "log": str(log_path),
    }


# --------------------------------------------------------------------------- #
# Phase G — compiled-fixture scan hook (orchestrator-run; placeholder here)
# --------------------------------------------------------------------------- #
def run_fixture_hook(
    args: argparse.Namespace, wt: Path, lib_dir: Path
) -> dict[str, Any]:
    suggested = (
        "MG_F0_LIB=<lib> METRICGUARD_ALLOW_ABSOLUTE_OUTPUT=1 MG_FORCE_ENTERPRISE=1 "
        "<python-with-lib-on-sys.path> -m metricguard.cli scan <fixture-root> "
        "--workers 10 --format json --output <evidence>/fixture_scan.json"
    )
    if not args.fixture_scan_cmd:
        return {
            "status": "DEFERRED_TO_ORCHESTRATOR",
            "note": "compiled-fixture scan is orchestrator-run per the F0 plan; "
                    "pass --fixture-scan-cmd to execute it inline",
            "suggested_cmd": suggested,
            "ok": True,
        }
    env = _scrubbed_env()
    env["MG_F0_LIB"] = str(lib_dir)
    if pin_tier(args) == PRE_FREEZE_TIER:
        # D-30: the gate runs while the two pre-freeze stamps are live in the
        # worktree (3/3 rulepack + 3/3 _build_info). Tell it to accept EXACTLY
        # that window — anything else still fails its integrity check.
        env["MG_F0_EXPECT_PRE_FREEZE_RELEASE_STAMPS"] = "1"
    try:
        proc = subprocess.run(
            ["bash", "-c", args.fixture_scan_cmd],
            cwd=str(wt), env=env, capture_output=True, text=True,
            timeout=3600, check=False,
        )
        rc, output = proc.returncode, proc.stdout + proc.stderr
    except subprocess.TimeoutExpired:
        rc, output = -9, "fixture scan timed out (60 min)"
    return {
        "status": "RAN",
        "cmd": args.fixture_scan_cmd,
        "rc": rc,
        "ok": rc == 0,
        "output_tail": _tail(output),
    }


# --------------------------------------------------------------------------- #
# Phase H — fail-closed hazard census re-run (full surface)
# --------------------------------------------------------------------------- #
def run_hazard_census(
    wt: Path, repo_root: Path, manifest_path: Path, evidence_dir: Path
) -> dict[str, Any]:
    sweep = wt / "scripts" / "factory" / "f0_hazard_sweep.py"
    if not sweep.is_file():
        sweep = repo_root / "scripts" / "factory" / "f0_hazard_sweep.py"
    if not sweep.is_file():
        return {"rc": 2, "error": "f0_hazard_sweep.py not found", "ok": False}
    out_json = evidence_dir / "HAZARD_CENSUS_FULL.json"
    proc = _run(
        [sys.executable, sweep, "--manifest", manifest_path, "--json", out_json],
        cwd=wt,  # manifest paths are worktree-relative
        env=_scrubbed_env(),
        timeout=1800,
    )
    result: dict[str, Any] = {
        "sweep": str(sweep),
        "rc": proc.returncode,
        "json": str(out_json),
        "ok": proc.returncode == 0 and out_json.is_file(),
        "stderr_tail": _tail(proc.stderr, 1500),
    }
    if out_json.is_file():
        try:
            result["totals"] = json.loads(
                out_json.read_text(encoding="utf-8")
            ).get("totals")
        except ValueError:
            result["ok"] = False
            result["error"] = "hazard census JSON unreadable"
    return result


# --------------------------------------------------------------------------- #
# Report + verdict
# --------------------------------------------------------------------------- #
def cross_version_c_comparison(
    builds: dict[str, list[dict[str, Any]]],
) -> dict[str, Any]:
    by_module: dict[str, dict[str, str]] = {}
    for ver, results in builds.items():
        for rec in results:
            sha = rec.get("c_sha256")
            if sha:
                by_module.setdefault(rec["module"], {})[ver] = sha
    differing = {
        mod: shas
        for mod, shas in by_module.items()
        if len(shas) > 1 and len(set(shas.values())) > 1
    }
    identical = sum(
        1 for shas in by_module.values()
        if len(shas) > 1 and len(set(shas.values())) == 1
    )
    return {
        "note": "informational — evidence base for a future --reuse-c ruling",
        "modules_compared": sum(1 for s in by_module.values() if len(s) > 1),
        "identical_across_versions": identical,
        "differing": differing,
    }


# Keys that may appear ONLY in a post-freeze production report. The lock
# validator (`artifact_input_lock.py:_reject_post_freeze_f0_fields`) rejects
# an F0 report carrying any of these anywhere; the pre-freeze tier re-checks
# the same invariant here so a NO-GO fires at the factory, not at lock build.
_POST_FREEZE_ONLY_KEYS = frozenset(
    {
        "artifact_input_lock_sha256",
        "ARTIFACT_INPUT_LOCK_SHA256",
        "artifact_family_id",
        "ARTIFACT_FAMILY_ID",
        "production_stamp_receipt",
        "post_lock_output",
    }
)


def _find_post_freeze_keys(value: Any, context: str) -> list[str]:
    found: list[str] = []
    if isinstance(value, dict):
        for key in sorted(set(value) & _POST_FREEZE_ONLY_KEYS):
            found.append(f"{context}.{key}")
        for key, child in value.items():
            found.extend(_find_post_freeze_keys(child, f"{context}.{key}"))
    elif isinstance(value, list):
        for index, child in enumerate(value):
            found.extend(_find_post_freeze_keys(child, f"{context}[{index}]"))
    return found


def _prefreeze_identity_failures(
    report: dict[str, Any],
    pin: dict[str, Any] | None,
    identity: dict[str, Any],
) -> list[str]:
    """Dedicated D-30 pre-freeze receipt validation (never the post path)."""
    failures: list[str] = []
    values = identity.get("values")
    contract = identity.get("contract")
    prefreeze_valid = (
        identity.get("record") == "BUILD_IDENTITY_EMBED_RECORD"
        and identity.get("schema_version") == 2
        and identity.get("binding_kind") == PRE_FREEZE_BINDING_KIND
        and identity.get("target") == BUILD_IDENTITY_TARGET_REL
        and isinstance(values, dict)
        and set(values)
        == {"IS_PRODUCTION_BUILD", "ENGINE_VERSION", "ENGINE_COMMIT"}
        and values.get("IS_PRODUCTION_BUILD") is True
        and isinstance(values.get("ENGINE_VERSION"), str)
        and values.get("ENGINE_VERSION") != ""
        and isinstance(values.get("ENGINE_COMMIT"), str)
        and _COMMIT_RE.fullmatch(str(values.get("ENGINE_COMMIT"))) is not None
        and isinstance(contract, dict)
        and contract.get("tier") == PRE_FREEZE_TIER
        and contract.get("engine_version") == values.get("ENGINE_VERSION")
        and contract.get("engine_commit") == values.get("ENGINE_COMMIT")
        and isinstance(pin, dict)
        and pin.get("engine_build_id")
        == f"{values.get('ENGINE_VERSION')}+{str(values.get('ENGINE_COMMIT'))[:9]}"
    )
    if not prefreeze_valid:
        failures.append(
            "PRE-FREEZE-RELEASE-IDENTITY: build identity receipt is missing "
            "or inconsistent with the three-sentinel release contract"
        )
    leaked = _find_post_freeze_keys(identity, "build_identity_embed")
    if leaked:
        failures.append(
            "PRE-FREEZE-RELEASE-IDENTITY: post-freeze key(s) leaked into a "
            f"pre-freeze receipt: {leaked} — the lock validator would reject "
            "this report"
        )
    restore = identity.get("restore") or {}
    if not restore.get("restored") or not restore.get("clean_after_restore"):
        failures.append(
            "PRE-FREEZE-IDENTITY-RESTORE: worktree not restored after "
            f"the pre-freeze stamp ({restore})"
        )
    checks = report.get("production_identity_self_check", {})
    built_versions = {
        ver for ver, records in report.get("builds", {}).items() if records
    }
    missing_checks = sorted(built_versions - set(checks))
    if not checks:
        failures.append(
            "PRE-FREEZE-IDENTITY-SELF-CHECK: pre-freeze identity was "
            "embedded but no built interpreter verified it"
        )
    elif missing_checks:
        failures.append(
            "PRE-FREEZE-IDENTITY-SELF-CHECK: missing compiled-lib checks "
            f"for built interpreters {missing_checks}"
        )
    wrong_tier = sorted(
        ver
        for ver, chk in checks.items()
        if not (isinstance(chk, dict) and chk.get("tier") == PRE_FREEZE_TIER)
    )
    if wrong_tier:
        failures.append(
            "PRE-FREEZE-IDENTITY-SELF-CHECK: non-pre-freeze check result for "
            f"interpreters {wrong_tier} — the dedicated pre-freeze probe "
            "must produce every entry in a pre-freeze report"
        )
    return failures


def compute_failures(report: dict[str, Any]) -> list[str]:
    failures: list[str] = list(report.get("manifest_problems", []))
    # A pinned run that cannot prove its pins reached the compiled lib has
    # produced an artifact that will fail closed at the customer's resolver.
    # That is a NO-GO here, not a warning.
    for ver, chk in report.get("pin_self_check", {}).items():
        if not chk.get("ok"):
            failures.append(
                f"PIN-SELF-CHECK[{ver}]: rc={chk.get('rc')} — "
                f"{_tail(str(chk.get('stderr_tail', '')), 400)}"
            )
    pin = report.get("pin_embed")
    if pin is not None:
        restore = pin.get("restore") or {}
        if not restore.get("restored") or not restore.get("clean_after_restore"):
            failures.append(
                f"PIN-RESTORE: worktree not restored after the pin stamp "
                f"({restore}) — the next counted run's preflight will refuse"
            )
        checks = report.get("pin_self_check", {})
        built_versions = {
            ver for ver, records in report.get("builds", {}).items() if records
        }
        missing_checks = sorted(built_versions - set(checks))
        if not checks:
            failures.append(
                "PIN-SELF-CHECK: pins were embedded but no version was "
                "verified — refusing to call an unverified pinned build GO"
            )
        elif missing_checks:
            failures.append(
                "PIN-SELF-CHECK: missing compiled-lib checks for built "
                f"interpreters {missing_checks}"
            )
    for ver, chk in report.get("production_identity_self_check", {}).items():
        if not chk.get("ok"):
            problems = (chk.get("observed") or {}).get("problems", [])
            failures.append(
                f"PRODUCTION-IDENTITY-SELF-CHECK[{ver}]: rc={chk.get('rc')} "
                f"problems={problems} — "
                f"{_tail(str(chk.get('stderr_tail', '')), 400)}"
            )
    identity = report.get("build_identity_embed")
    if (pin is None) != (identity is None):
        failures.append(
            "PROTECTED-STAMP-COUPLING: pin and production-identity receipts "
            "must either both be present or both be absent"
        )
    if identity is not None and identity.get("tier") == PRE_FREEZE_TIER:
        failures.extend(_prefreeze_identity_failures(report, pin, identity))
    elif identity is not None:
        values = identity.get("values")
        post_lock_output = identity.get("post_lock_output")
        payload = (
            post_lock_output.get("payload")
            if isinstance(post_lock_output, dict)
            else None
        )
        lock_binding = (
            payload.get("artifact_input_lock")
            if isinstance(payload, dict)
            else None
        )
        lock_sha256 = (
            values.get("ARTIFACT_INPUT_LOCK_SHA256")
            if isinstance(values, dict)
            else None
        )
        family_id = (
            values.get("ARTIFACT_FAMILY_ID")
            if isinstance(values, dict)
            else None
        )
        expected_family = (
            _ARTIFACT_FAMILY_PREFIX + lock_sha256
            if isinstance(lock_sha256, str) and _SHA256_RE.fullmatch(lock_sha256)
            else None
        )
        contract = identity.get("contract")
        expected_source_date_epoch = (
            contract.get("source_date_epoch") if isinstance(contract, dict) else None
        )
        expected_payload_fields = {
            "candidate_only",
            "counted",
            "target",
            "replica",
            "invocation_id",
            "builder_id",
            "runner_attestation_sha256",
            "artifact_input_lock",
            "artifact_family_id",
            "source_date_epoch",
            "artifact_version",
            "engine_build_id",
            "build_version",
            "values",
            "source",
        }
        post_lock_valid = (
            identity.get("record") == "BUILD_IDENTITY_EMBED_RECORD"
            and identity.get("schema_version") == 2
            and identity.get("binding_kind")
            == "EXACT_ARTIFACT_INPUT_LOCK_FILE_SHA256"
            and identity.get("target") == BUILD_IDENTITY_TARGET_REL
            and isinstance(values, dict)
            and set(values)
            == {
                "IS_PRODUCTION_BUILD",
                "ENGINE_VERSION",
                "ENGINE_COMMIT",
                "ARTIFACT_FAMILY_ID",
                "ARTIFACT_INPUT_LOCK_SHA256",
            }
            and values.get("IS_PRODUCTION_BUILD") is True
            and expected_family is not None
            and family_id == expected_family
            and isinstance(contract, dict)
            and isinstance(post_lock_output, dict)
            and set(post_lock_output) == {"payload", "payload_sha256"}
            and isinstance(payload, dict)
            and set(payload) == expected_payload_fields
            and post_lock_output.get("payload_sha256")
            == _canonical_payload_sha256(payload)
            and payload.get("candidate_only") is True
            and payload.get("counted") is True
            and payload.get("target") == contract.get("production_target")
            and payload.get("replica") == contract.get("production_replica")
            and payload.get("invocation_id")
            == contract.get("production_invocation_id")
            and _post_lock_builder_provenance_is_valid(identity, payload)
            and isinstance(lock_binding, dict)
            and set(lock_binding)
            == {"file_sha256", "payload_sha256", "artifact_source_commit"}
            and lock_binding.get("file_sha256") == lock_sha256
            and lock_binding.get("payload_sha256")
            == contract.get("artifact_input_lock_payload_sha256")
            and lock_binding.get("artifact_source_commit")
            == values.get("ENGINE_COMMIT")
            and payload.get("artifact_family_id") == family_id
            and payload.get("source_date_epoch")
            == expected_source_date_epoch
            and payload.get("artifact_version") == values.get("ENGINE_VERSION")
            and payload.get("build_version")
            == contract.get("production_output_build_version")
            and payload.get("values") == values
            and payload.get("source")
            == {"path": BUILD_IDENTITY_TARGET_REL, "sha256": identity.get("after_sha256")}
            and payload.get("engine_build_id")
            == f"{values.get('ENGINE_VERSION')}+{str(values.get('ENGINE_COMMIT'))[:9]}"
        )
        if not post_lock_valid:
            failures.append(
                "POST-LOCK-PRODUCTION-OUTPUT: build identity receipt is missing "
                "or inconsistent; pre-lock F0 evidence is not a production output"
            )
        restore = identity.get("restore") or {}
        if not restore.get("restored") or not restore.get("clean_after_restore"):
            failures.append(
                "PRODUCTION-IDENTITY-RESTORE: worktree not restored after "
                f"the production stamp ({restore})"
            )
        checks = report.get("production_identity_self_check", {})
        built_versions = {
            ver for ver, records in report.get("builds", {}).items() if records
        }
        missing_checks = sorted(built_versions - set(checks))
        if not checks:
            failures.append(
                "PRODUCTION-IDENTITY-SELF-CHECK: production identity was "
                "embedded but no built interpreter verified it"
            )
        elif missing_checks:
            failures.append(
                "PRODUCTION-IDENTITY-SELF-CHECK: missing compiled-lib checks "
                f"for built interpreters {missing_checks}"
            )
    for ver, info in report.get("toolchain", {}).items():
        if isinstance(info, dict) and not info.get("ok"):
            err = str(info.get("error", "venv setup failed"))
            label = ("TOOLCHAIN-HARNESS" if err.startswith("HARNESS-ERROR")
                     else "TOOLCHAIN")
            failures.append(f"{label}[{ver}]: {err}")
    for ver, results in report.get("builds", {}).items():
        for rec in results:
            # "interpreted-by-policy" (DEC-F0-001) is a sanctioned outcome,
            # never a failure — a policy-complete build can reach GO.
            if rec.get("status") not in ("ok", "cached", "interpreted-by-policy"):
                failures.append(
                    f"BUILD[{ver}] {rec['module']}: {rec.get('status')} — "
                    f"{_tail(str(rec.get('error', '')), 300)} (log: {rec.get('log')})"
                )
    for ver, mat in report.get("policy_materialization", {}).items():
        for rec in mat.get("modules", []):
            if rec.get("error"):
                failures.append(
                    f"POLICY-MATERIALIZE[{ver}] {rec['module']}: {rec['error']}"
                )
    for ver, audit in report.get("abi3_audit", {}).items():
        if not audit.get("ok"):
            failures.append(
                f"ABI3-AUDIT[{ver}]: mode={audit.get('mode')} rc={audit.get('rc')} "
                f"violations={len(audit.get('violations', []))} "
                f"misnamed={len(audit.get('misnamed_not_abi3', []))} "
                f"(see {audit.get('output_file')})"
            )
    for build_ver, per_smoke in report.get("import_smoke", {}).items():
        for smoke_ver, res in per_smoke.items():
            if res.get("skipped"):
                continue
            if res.get("harness_error"):
                # Distinct class (v1.1): harness misconfiguration, module
                # verdicts withheld — NOT 147 artifact failures.
                failures.append(
                    f"SMOKE-HARNESS[build {build_ver} under {smoke_ver}]: "
                    f"{res['harness_error']} (log: {res.get('log')})"
                )
                continue
            if res.get("fail") or res.get("missing"):
                mods = [f["module"] for f in res.get("failures", [])][:20]
                failures.append(
                    f"SMOKE[build {build_ver} under {smoke_ver}]: "
                    f"{res.get('fail', 0)} failed, "
                    f"{len(res.get('missing', []))} missing — {mods}"
                )
    bp = report.get("breakpoints", {})
    if bp and not bp.get("ok"):
        bp_label = "BREAKPOINTS-HARNESS" if bp.get("rc") == 4 else "BREAKPOINTS"
        failures.append(f"{bp_label}: rc={bp.get('rc')} (log: {bp.get('log')})")
    fixture = report.get("fixture_scan", {})
    if fixture.get("status") == "RAN" and not fixture.get("ok"):
        failures.append(f"FIXTURE-SCAN: rc={fixture.get('rc')}")
    census = report.get("hazard_census", {})
    if census and not census.get("ok"):
        failures.append(f"HAZARD-CENSUS: rc={census.get('rc')} "
                        f"{census.get('error', '')}")
    failures.extend(report.get("postflight_failures", []))
    return failures


def render_markdown(report: dict[str, Any]) -> str:
    lines: list[str] = []
    verdict = report["verdict"]
    lines.append("# F0 COUNTED RUN — REPORT")
    lines.append("")
    lines.append(f"- **Date:** {report['started_utc']} → {report['finished_utc']}")
    lines.append(f"- **Pinned SHA:** `{report['git_proof']['full_sha']}`")
    lines.append(f"- **Worktree:** `{report['git_proof']['worktree']}` "
                 "(linked, clean pre+post — see git_proof)")
    lines.append(f"- **Runner:** {report['runner_version']}")
    lines.append(f"- **Filters active:** {report['filters_active']}")
    lines.append("")
    lines.append(f"## VERDICT: **{verdict}**")
    lines.append("")
    failures = report["failures"]
    if failures:
        lines.append(f"### Failures ({len(failures)}) — fail-closed, exact list")
        lines.append("")
        for f in failures:
            lines.append(f"- {f}")
    else:
        lines.append("No failures recorded.")
    lines.append("")
    m = report["manifest_summary"]
    lines.append("## Manifest")
    lines.append("")
    lines.append(f"- {m['file_count']} tracked .py / {m['total_lines']} lines "
                 f"(expected {m['expected_file_count']}); manifest: `{m['path']}`")
    lines.append("")
    pol = report.get("compile_policy")
    if pol:
        lines.append("## Compile policy (DEC-F0-001 exclusions)")
        lines.append("")
        lines.append(f"- Policy: `{pol['path']}` (sha256 `{pol['sha256']}`, "
                     f"version {pol['version']}, {pol['date']})")
        lines.append(f"- Decision ref: {pol['decision_ref']}")
        for mod, pid in sorted(pol["excluded"].items()):
            lines.append(f"- `{mod}` → interpreted-by-policy (predicate `{pid}`)")
        lines.append("")
    identity = report.get("build_identity_embed")
    pin = report.get("pin_embed")
    if identity:
        lines.append("## Protected production stamps")
        lines.append("")
        lines.append(
            f"- Rulepack pins: record `{pin.get('record_path') if pin else '?'}`; "
            f"build id `{pin.get('engine_build_id') if pin else '?'}`"
        )
        values = identity["values"]
        if identity.get("tier") == PRE_FREEZE_TIER:
            lines.append(
                f"- Build identity (PRE-FREEZE release tier, D-30): "
                f"production={values['IS_PRODUCTION_BUILD']} "
                f"version `{values['ENGINE_VERSION']}` commit "
                f"`{values['ENGINE_COMMIT']}`; lock-derived sentinels remain "
                f"dev anchors by design; record `{identity['record_path']}`"
            )
            lines.append(
                f"- Temporary dirty window: `{PIN_TARGET_REL}` 3/3 + "
                f"`{BUILD_IDENTITY_TARGET_REL}` 3/3; restored clean="
                f"{(identity.get('restore') or {}).get('clean_after_restore')}"
            )
        else:
            lines.append(
                f"- Build identity: production={values['IS_PRODUCTION_BUILD']} "
                f"version `{values['ENGINE_VERSION']}` commit "
                f"`{values['ENGINE_COMMIT']}` family "
                f"`{values['ARTIFACT_FAMILY_ID']}` input-lock file sha256 "
                f"`{values['ARTIFACT_INPUT_LOCK_SHA256']}`; record "
                f"`{identity['record_path']}`"
            )
            contract = identity.get("contract") or {}
            lines.append(
                f"- Protected builder: `{contract.get('production_builder_id', '?')}`; "
                "runner attestation sha256 "
                f"`{contract.get('runner_attestation_sha256', '?')}`; replica "
                f"`{contract.get('production_replica', '?')}`"
            )
            lines.append(
                f"- Temporary dirty window: `{PIN_TARGET_REL}` 3/3 + "
                f"`{BUILD_IDENTITY_TARGET_REL}` 5/5; restored clean="
                f"{(identity.get('restore') or {}).get('clean_after_restore')}"
            )
        for ver, check in sorted(
            report.get("production_identity_self_check", {}).items()
        ):
            lines.append(
                f"- Compiled identity self-check {ver}: "
                f"{'PASS' if check.get('ok') else 'FAIL'}"
            )
        lines.append("")
    est = report.get("estimate", {})
    if est:
        lines.append("## Time budget (upfront estimate vs actual)")
        lines.append("")
        lines.append(
            f"- Estimated: {est['grand_total_hours']} h total "
            f"(per-version pool makespan {est['per_version_pool_makespan_sec']}s, "
            f"jobs={est['model']['jobs']}, signal_classifier TBD "
            f"{est['model']['signal_classifier_est_min_TBD']} min)"
        )
        lines.append(f"- Actual wall: {report.get('total_wall_seconds', '?')}s")
        lines.append("")
    lines.append("## Builds")
    lines.append("")
    lines.append("| Version | ok | cached | interpreted-by-policy | failed "
                 "| timeout | wall (s) |")
    lines.append("|---|---:|---:|---:|---:|---:|---:|")
    for ver, results in report.get("builds", {}).items():
        counts = {"ok": 0, "cached": 0, "interpreted-by-policy": 0,
                  "failed": 0, "timeout": 0}
        for rec in results:
            counts[rec.get("status", "failed")] = counts.get(
                rec.get("status", "failed"), 0) + 1
        wall = report.get("build_walls", {}).get(ver, "?")
        lines.append(
            f"| {ver} | {counts['ok']} | {counts['cached']} "
            f"| {counts['interpreted-by-policy']} | {counts['failed']} "
            f"| {counts['timeout']} | {wall} |"
        )
    lines.append("")
    lines.append("Per-module detail: `BUILD_RESULTS_<version>.json` in this directory.")
    lines.append("")
    lines.append("## abi3 audit")
    lines.append("")
    for ver, audit in report.get("abi3_audit", {}).items():
        lines.append(
            f"- {ver}: mode={audit.get('mode')} so_count={audit.get('so_count')} "
            f"ok={audit.get('ok')} → `{audit.get('output_file')}`"
        )
    lines.append("")
    lines.append("## Import smoke (build × interpreter)")
    lines.append("")
    for build_ver, per_smoke in report.get("import_smoke", {}).items():
        for smoke_ver, res in per_smoke.items():
            if res.get("skipped"):
                lines.append(f"- build {build_ver} under {smoke_ver}: SKIPPED "
                             f"({res['skipped']})")
            else:
                lines.append(
                    f"- build {build_ver} under {smoke_ver}: "
                    f"{res.get('pass', 0)} pass / {res.get('fail', 0)} fail / "
                    f"{len(res.get('missing', []))} missing"
                )
    lines.append("")
    bp = report.get("breakpoints", {})
    lines.append("## Breakpoint tests (MG_F0_EXPECT_COMPILED=1)")
    lines.append("")
    lines.append(f"- rc={bp.get('rc')} ok={bp.get('ok')} lib={bp.get('lib_version')} "
                 f"(log: `{bp.get('log')}`)")
    lines.append("")
    fixture = report.get("fixture_scan", {})
    lines.append("## Compiled-fixture scan hook")
    lines.append("")
    lines.append(f"- status={fixture.get('status')} "
                 f"{'rc=' + str(fixture.get('rc')) if 'rc' in fixture else ''}")
    if fixture.get("suggested_cmd"):
        lines.append(f"- suggested: `{fixture['suggested_cmd']}`")
    lines.append("")
    census = report.get("hazard_census", {})
    lines.append("## Hazard census (full surface)")
    lines.append("")
    lines.append(f"- rc={census.get('rc')} totals={census.get('totals')} → "
                 f"`{census.get('json')}`")
    lines.append("")
    cc = report.get("cross_version_c", {})
    if cc:
        lines.append("## Cross-version generated-C comparison (informational)")
        lines.append("")
        lines.append(
            f"- {cc.get('identical_across_versions', 0)} identical / "
            f"{len(cc.get('differing', {}))} differing of "
            f"{cc.get('modules_compared', 0)} compared — evidence for a future "
            "--reuse-c ruling (Cython FAQ: generated C is portable across "
            "supported Python versions)"
        )
        lines.append("")
    lines.append(f"F0_COUNTED_VERDICT: {verdict}")
    lines.append("")
    return "\n".join(lines)


# --------------------------------------------------------------------------- #
# main
# --------------------------------------------------------------------------- #
def _state_sig(state_path: Path) -> str | None:
    try:
        return json.loads(state_path.read_text(encoding="utf-8")).get("build_sig")
    except (OSError, ValueError):
        return None


def main(argv: list[str] | None = None) -> int:
    args = parse_args(argv)
    tier = pin_tier(args)
    protected_carrier_preflight = (
        _verify_protected_carrier_sha(getattr(args, "protected_carrier_sha", None))
        if tier == POST_FREEZE_TIER
        else None
    )
    repo_root = Path(__file__).resolve().parents[2]
    interps = _interpreters(args)
    versions = _selected_versions(args)
    started = _utc_now()
    t_start = time.perf_counter()

    if args.estimate_only:
        # READ-ONLY estimate path (v1.1): derive the manifest from git
        # plumbing at --sha. Creates NO worktree, NO workdir and NO evidence
        # files (v1 created all three even under --estimate-only).
        full_sha = _resolve_sha(repo_root, args.sha)
        est_manifest, est_problems = derive_manifest_from_git(
            repo_root, full_sha, args
        )
        selected = _selected_modules(est_manifest, args)
        print(
            f"[f0-counted] manifest (from git plumbing — no worktree): "
            f"{est_manifest['file_count']} files / "
            f"{est_manifest['total_lines']} lines @ {full_sha[:12]}"
        )
        for prob in est_problems:
            print(f"[f0-counted] WARNING: {prob}")
        print_estimate(build_estimate(selected, versions, args))
        print("[f0-counted] --estimate-only: exiting before any build "
              "(no worktree/workdir/evidence files were created).")
        return 0

    git_proof = preflight_worktree(args, repo_root)
    if protected_carrier_preflight is not None:
        git_proof["protected_carrier_preflight"] = protected_carrier_preflight
    wt: Path = args.worktree
    full_sha = git_proof["full_sha"]

    # Validate source version, resolved commit and build-id agreement while the
    # worktree is still pristine.  No temporary stamp may be applied before
    # this source-bound contract is proven. The D-30 pre-freeze release tier
    # has its own validator; the post-freeze contract path is unchanged.
    if tier == PRE_FREEZE_TIER:
        production_contract = validate_prefreeze_release_contract(
            wt, args, full_sha
        )
    else:
        production_contract = validate_production_identity_contract(
            wt, args, full_sha
        )

    workdir: Path = args.workdir or wt.parent / (wt.name + "-work")
    if str(workdir.resolve()).startswith(str(wt.resolve()) + os.sep):
        _die("--workdir must live OUTSIDE the worktree (source-edit-free invariant)")
    if args.resume:
        sig = _build_signature(args)
        matched = [
            v for v in ALL_VERSIONS
            if _state_sig(workdir / f"v{v}" / "state.json") == sig
        ]
        if not matched:
            _die(
                f"--resume: no v*/state.json under {workdir} matches the "
                "current build signature — wrong --workdir/--worktree, or a "
                "build-input change (--extra-cflag / --reuse-c / build-driver "
                "edit) invalidated the cache. Re-run WITHOUT --resume if a "
                "full rebuild is intended."
            )
        print(
            f"[f0-counted] --resume: prior build state matches for versions "
            f"{matched}; unchanged-source modules with an existing .so stay "
            "cached — only failed/changed modules rebuild. Audits, import "
            "smoke, breakpoints, fixture hook and hazard census re-run fresh.",
            flush=True,
        )
    workdir.mkdir(parents=True, exist_ok=True)
    evidence_dir: Path = args.evidence_dir
    evidence_dir.mkdir(parents=True, exist_ok=True)

    # Phase A3 — stamp build pins BEFORE the manifest is derived, so every
    # recorded sha256 describes exactly the bytes that get compiled. Restored
    # in the `finally` below, before the postflight cleanliness proof.
    pin_embed: dict[str, Any] | None = None
    identity_embed: dict[str, Any] | None = None
    previous_build_environment = _apply_locked_build_environment(production_contract)
    try:
        if pins_requested(args):
            # Deliberate ordering: rulepack pins first, production identity
            # second, then derive_manifest() sees the exact combined source
            # bytes that will enter Cython.
            pin_embed = embed_build_pins(wt, args, evidence_dir)
            if tier == PRE_FREEZE_TIER:
                identity_embed = embed_prefreeze_identity(
                    wt, args, evidence_dir, full_sha
                )
            else:
                identity_embed = embed_production_identity(
                    wt, args, evidence_dir, full_sha
                )
        return _run_build(
            args, repo_root, wt, workdir, evidence_dir, full_sha, git_proof,
            interps, versions, started, t_start, pin_embed, identity_embed, argv,
            production_contract,
        )
    finally:
        # Crash path only: a completed run restores inside _run_build so that
        # postflight_worktree still proves a clean tree at the pinned SHA. This
        # also catches a failure between the pin and identity stamp, when the
        # second receipt has not yet been returned.
        protected_requested = pins_requested(args)
        pin_restore = (pin_embed or {}).get("restore") or {}
        identity_restore = (identity_embed or {}).get("restore") or {}
        completed_restore = bool(
            pin_embed is not None
            and identity_embed is not None
            and pin_restore.get("restored")
            and pin_restore.get("clean_after_restore")
            and identity_restore.get("restored")
            and identity_restore.get("clean_after_restore")
        )
        try:
            if protected_requested and not completed_restore:
                restore = restore_protected_build_inputs(wt)
                if pin_embed is not None:
                    pin_embed["restore"] = restore
                if identity_embed is not None:
                    identity_embed["restore"] = restore
        finally:
            _restore_locked_build_environment(previous_build_environment)


def _run_build(
    args: argparse.Namespace,
    repo_root: Path,
    wt: Path,
    workdir: Path,
    evidence_dir: Path,
    full_sha: str,
    git_proof: dict[str, Any],
    interps: dict[str, str],
    versions: list[str],
    started: str,
    t_start: float,
    pin_embed: dict[str, Any] | None,
    identity_embed: dict[str, Any] | None,
    argv: list[str] | None,
    production_contract: dict[str, Any] | None,
) -> int:
    """The counted build itself. Split out of :func:`main` purely so the pin
    stamp can be undone in a `finally` without indenting the whole body."""
    manifest, tracked, manifest_problems = derive_manifest(wt, full_sha, args)
    manifest_path = evidence_dir / "FULL_SURFACE_MANIFEST.json"
    manifest_path.write_text(json.dumps(manifest, indent=1) + "\n", encoding="utf-8")
    selected = _selected_modules(manifest, args)
    filters_active = bool(args.modules) or bool(args.only_version)
    print(
        f"[f0-counted] manifest: {manifest['file_count']} files / "
        f"{manifest['total_lines']} lines @ {full_sha[:12]} → {manifest_path}"
    )

    policy: dict[str, Any] | None = None
    if args.compile_policy:
        policy = load_compile_policy(args.compile_policy, manifest)
        print(
            f"[f0-counted] compile policy {policy['path']} "
            f"(sha256 {policy['sha256'][:12]}): "
            f"{len(policy['excluded'])} module(s) interpreted-by-policy: "
            f"{sorted(policy['excluded'])}"
        )

    est = build_estimate(selected, versions, args)
    print_estimate(est)

    # (--estimate-only exited before preflight — this path always builds.)
    drivers = write_drivers(workdir / "drivers")
    uv = shutil.which("uv")
    cc_version = _run(["cc", "--version"]).stdout.splitlines()
    report: dict[str, Any] = {
        "runner_version": RUNNER_VERSION,
        "started_utc": started,
        "argv": sys.argv[1:] if argv is None else argv,
        "git_proof": git_proof,
        "workdir": str(workdir),
        "evidence_dir": str(evidence_dir),
        "machine": {
            "platform": platform.platform(),
            "cc": cc_version[0] if cc_version else "unknown",
            "uv": uv or "absent (python -m venv fallback)",
        },
        "manifest_summary": {
            "file_count": manifest["file_count"],
            "total_lines": manifest["total_lines"],
            "expected_file_count": args.expect_file_count,
            "path": str(manifest_path),
        },
        "manifest_problems": manifest_problems,
        "estimate": est,
        "filters_active": filters_active,
        "resume": bool(args.resume),
        "postflight_only": bool(args.postflight_only),
        "compile_policy": policy,
        "policy_materialization": {},
        "toolchain": {},
        "builds": {},
        "build_walls": {},
        "abi3_audit": {},
        "import_smoke": {},
        "pin_embed": pin_embed,
        "pin_self_check": {},
        "build_identity_embed": identity_embed,
        "production_identity_self_check": {},
        "build_environment": dict(
            production_contract.get("build_environment", {})
            if production_contract is not None
            else {}
        ),
    }

    # Phase A2 — venvs for the selected build versions.
    for ver in versions:
        print(f"[f0-counted] ensuring venv {ver} ({interps[ver]}) ...", flush=True)
        report["toolchain"][ver] = ensure_venv(ver, interps[ver], workdir, wt, args, uv)

    smoke_pythons: dict[str, Path] = {}
    for ver in ALL_VERSIONS:
        candidate = workdir / "venvs" / ver / "bin" / "python"
        if candidate.exists():
            smoke_pythons[ver] = candidate

    # Phase C/D/E — per-version build → overlay → audit → smoke.
    audit_bin = ensure_abi3audit(workdir, interps["3.12"], uv, args)
    report["machine"]["abi3audit"] = str(audit_bin) if audit_bin else "unavailable"
    first_c_dir: Path | None = None
    for ver in versions:
        tc = report["toolchain"][ver]
        if not tc.get("ok"):
            report["builds"][ver] = []
            continue
        print(f"[f0-counted] ==== building {ver} "
              f"({len(selected)} modules, jobs={args.jobs}) ====", flush=True)
        t_ver = time.perf_counter()
        results, c_dir = build_version(
            ver, Path(tc["venv_python"]), manifest, selected, workdir, wt,
            drivers, args, first_c_dir, policy=policy,
        )
        if first_c_dir is None:
            first_c_dir = c_dir
        report["builds"][ver] = results
        report["build_walls"][ver] = round(time.perf_counter() - t_ver, 1)
        (evidence_dir / f"BUILD_RESULTS_{ver}.json").write_text(
            json.dumps(results, indent=1) + "\n", encoding="utf-8"
        )

        lib_dir = workdir / f"v{ver}" / "lib"
        if policy:
            # DEC-F0-001: remove stale .so for excluded modules (a leftover
            # .so would shadow the .py) and place the interpreted source —
            # BEFORE the abi3 audit walks lib for .so files.
            mat = materialize_policy_modules(wt, policy, manifest, lib_dir)
            report["policy_materialization"][ver] = mat
            print(
                f"[f0-counted] [{ver}] policy materialization: "
                f"{len(mat['modules'])} interpreted module(s), ok={mat['ok']}"
            )
        linked = overlay_data_files(wt, tracked, lib_dir)
        print(f"[f0-counted] [{ver}] data overlay: {linked} non-.py files linked")
        report["abi3_audit"][ver] = abi3_audit(
            ver, lib_dir, audit_bin, evidence_dir, workdir
        )

        built = [
            r["module"] for r in results
            if r.get("status") in ("ok", "cached", "interpreted-by-policy")
        ]
        interpreted_mods = [
            r["module"] for r in results
            if r.get("status") == "interpreted-by-policy"
        ]
        report["import_smoke"][ver] = import_smoke(
            ver, lib_dir, smoke_pythons, drivers, built, args, workdir,
            interpreted_modules=interpreted_mods,
        )

        if pin_embed is not None:
            # Requirement (d): prove the pins actually reached THIS compiled
            # lib. A pin that stops at the source tree yields an artifact that
            # fails closed at the customer, so the check belongs here — per
            # version, against that version's own smoke interpreter.
            probe_py = smoke_pythons.get(ver) or Path(
                report["toolchain"][ver]["venv_python"])
            report["pin_self_check"][ver] = pin_self_check(
                lib_dir, Path(pin_embed["record_path"]), probe_py
            )
        if identity_embed is not None:
            probe_py = smoke_pythons.get(ver) or Path(
                report["toolchain"][ver]["venv_python"]
            )
            if identity_embed.get("tier") == PRE_FREEZE_TIER:
                # D-30: the dedicated pre-freeze probe — 3 sentinels plus
                # proof the lock-derived pair is still the dev anchors.
                report["production_identity_self_check"][ver] = (
                    prefreeze_identity_self_check(
                        lib_dir,
                        probe_py,
                        str(args.production_engine_version),
                        str(args.production_engine_commit),
                    )
                )
            else:
                report["production_identity_self_check"][ver] = (
                    production_identity_self_check(
                        lib_dir,
                        probe_py,
                        str(args.production_engine_version),
                        str(args.production_engine_commit),
                        str(args.artifact_input_lock_file_sha256),
                    )
                )

    # Phase F — breakpoint tests against one compiled lib.
    bp_ver = args.breakpoints_lib_version
    if bp_ver not in report["builds"] or not report["builds"].get(bp_ver):
        bp_ver = next((v for v in versions if report["builds"].get(v)), None)
    if bp_ver:
        report["breakpoints"] = run_breakpoints(
            args, wt, repo_root, workdir / f"v{bp_ver}" / "lib", bp_ver,
            drivers, workdir,
        )
    else:
        report["breakpoints"] = {"rc": 2, "ok": False,
                                 "error": "no built lib available"}

    # Phase G — compiled-fixture scan hook (placeholder unless a cmd is given).
    fixture_lib = workdir / f"v{bp_ver or versions[0]}" / "lib"
    report["fixture_scan"] = run_fixture_hook(args, wt, fixture_lib)

    # Phase H — hazard census re-run over the full derived surface.
    report["hazard_census"] = run_hazard_census(
        wt, repo_root, manifest_path, evidence_dir
    )

    # Undo both protected stamps BEFORE the postflight proof, so postflight
    # remains the same unmodified "tree is clean at the pinned SHA" check it
    # has always been. main()'s ``finally`` is the crash-path net.
    if pin_embed is not None or identity_embed is not None:
        restore = restore_protected_build_inputs(wt)
        if pin_embed is not None:
            pin_embed["restore"] = restore
        if identity_embed is not None:
            identity_embed["restore"] = restore

    if (
        production_contract is not None
        and production_contract.get("protected_carrier_sha") is not None
    ):
        # Post-freeze only: the pre-freeze release tier has no carrier
        # contract (the executing repo is the developer checkout, proven
        # separately by the worktree pre/postflight at the pinned SHA).
        report["git_proof"]["protected_carrier_postflight"] = (
            _verify_protected_carrier_sha(
                production_contract["protected_carrier_sha"]
            )
        )

    # Post-run integrity + verdict.
    post, post_failures = postflight_worktree(wt, full_sha)
    report["git_proof"].update(post)
    report["postflight_failures"] = post_failures
    report["cross_version_c"] = cross_version_c_comparison(report["builds"])
    report["total_wall_seconds"] = round(time.perf_counter() - t_start, 1)
    report["finished_utc"] = _utc_now()

    failures = compute_failures(report)
    report["failures"] = failures
    if failures:
        verdict = "NO-GO"
    elif filters_active:
        verdict = "PARTIAL"
    else:
        verdict = "GO"
    if verdict == "GO" and report["fixture_scan"].get("status") != "RAN":
        verdict = "GO (fixture scan deferred to orchestrator)"
    report["verdict"] = verdict

    report_path = evidence_dir / "F0_COUNTED_REPORT.json"
    _write_atomic_json_receipt(report_path, report)
    emitted_receipt = emit_post_lock_output_receipt(
        report=report,
        identity_embed=identity_embed,
        verdict=verdict,
        report_path=report_path,
        manifest_path=manifest_path,
        workdir=workdir,
        evidence_dir=evidence_dir,
    )
    if emitted_receipt is not None:
        print(
            "[f0-counted] post-lock production output: "
            f"{emitted_receipt['path']} sha256={emitted_receipt['sha256']}"
        )
    (evidence_dir / "F0_COUNTED_REPORT.md").write_text(
        render_markdown(report), encoding="utf-8"
    )
    print(f"[f0-counted] report: {evidence_dir / 'F0_COUNTED_REPORT.json'}")
    for failure in failures[:40]:
        print(f"[f0-counted] FAIL: {failure}")
    print(f"F0_COUNTED_VERDICT: {verdict}")
    if failures:
        return 1
    return 3 if filters_active else 0


if __name__ == "__main__":
    sys.exit(main())
