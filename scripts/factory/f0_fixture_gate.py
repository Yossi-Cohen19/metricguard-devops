#!/usr/bin/env python3
"""F0 widened compiled-fixture gate (counted-F0 v5 element; EQ-003 preview).

Proves the COMPILED engine (an F0 lib tree, ``MG_F0_LIB`` or ``--lib``)
produces byte-identical scan output to the INTERPRETED engine at the same
pinned SHA on real fixture repos covering every ET-005-touched engine module:

  go_scanner            -> node_exporter, statsd_exporter        (Go)
  cli/cluster/human_issue -> every repo (unconditional pipeline)
  (python pipeline)     -> sentry-python                          (Py)
  ts_scanner            -> dd-trace-js                            (TS)
  java_dfa              -> metrics (Dropwizard)                   (Java)
  csharp_dfa            -> prometheus-net                         (C#)

Both sides launch FROM THE PINNED WORKTREE (``--worktree``): the interpreted
side runs the worktree source, the compiled side runs a scratch COPY of the
lib with a fresh symlink overlay of the worktree's tracked non-.py files.
Both sides use the identical console-entry-point launch form (``-m`` cannot
launch a compiled ``.abi3.so`` -- no code object) and a PYTHONPATH boot dir
whose sitecustomize strips the main venv's PEP 660 editable finder (the
finder SHADOWS PYTHONPATH; class-aware predicate per ET-003).

``mg-cs-ssa`` is NOT git-tracked, so it is pinned via ``MG_CS_SSA_BINARY``
to the same binary for BOTH sides (asymmetric presence would read as drift).
All other SSA assets (mg-go-ssa, mg-java-ssa.jar, mg-ts-taint.js +
node_modules) are tracked and covered by the overlay.

Every run is strictly serial with a cold prescan cache; the user's warm
cache is saved up front and restored in a ``finally`` (robust against any
in-gate failure -- the runner's 60-min hook timeout SIGKILLs us, so the
budget check below must trip first).

Exit 0 iff EVERY repo pair is ZERO-DELTA (F6 semantic_drift == 0 AND strict
byte-level row-multiset identity) and both sides' import-isolation probes
pass. Any other outcome exits 1 with an explicit failure list.
"""

from __future__ import annotations

import argparse
import gzip
import hashlib
import json
import os
import shutil
import subprocess
import sys
import tempfile
import time
from collections import Counter
from pathlib import Path

REPOS = [
    # (label, repo path relative to the MAIN checkout, language tag)
    ("node_exporter", "repos_with_active_findings/N/node_exporter", "go"),
    ("statsd_exporter", "repos_with_active_findings/S/statsd_exporter", "go"),
    ("sentry-python", "repos_with_active_findings/S/sentry-python", "py"),
    ("dd-trace-js", "repos_with_active_findings/D/dd-trace-js", "ts"),
    ("metrics", "repos_with_active_findings/M/metrics", "java"),
    ("prometheus-net", "repos_with_active_findings/P/prometheus-net", "cs"),
]

MAIN = Path("/Users/yossi/MetricGuard")
VENV_PY = MAIN / ".venv/bin/python"
CS_SSA_DEFAULT = (
    MAIN / "metricguard/scanners/deep_scan/csharp/bin/Release/net10.0/"
    "osx-arm64/publish/mg-cs-ssa"
)

SITECUSTOMIZE = '''\
import sys


def _tag(f):
    return (
        getattr(f, "__module__", "")
        + getattr(f, "__name__", "")
        + type(f).__module__
        + type(f).__name__
    ).lower()


sys.meta_path[:] = [f for f in sys.meta_path if "editable" not in _tag(f)]
'''

PROBE = '''\
from __future__ import annotations

import json
import multiprocessing as mp
import sys

ROOT = sys.argv[1]          # expected resolution root (lib copy or worktree)
COMPILED = sys.argv[2] == "compiled"


def probe(tag: str) -> None:
    import metricguard
    import metricguard.cli
    import metricguard.models.finding
    import metricguard.ux.signal_classifier

    if COMPILED:
        checks = [
            ("metricguard", metricguard.__file__, "/metricguard/__init__.abi3.so"),
            ("cli", metricguard.cli.__file__, "/metricguard/cli.abi3.so"),
            ("models.finding", metricguard.models.finding.__file__,
             "/metricguard/models/finding.py"),
            ("ux.signal_classifier", metricguard.ux.signal_classifier.__file__,
             "/metricguard/ux/signal_classifier.abi3.so"),
        ]
    else:
        checks = [
            ("metricguard", metricguard.__file__, "/metricguard/__init__.py"),
            ("cli", metricguard.cli.__file__, "/metricguard/cli.py"),
            ("models.finding", metricguard.models.finding.__file__,
             "/metricguard/models/finding.py"),
            ("ux.signal_classifier", metricguard.ux.signal_classifier.__file__,
             "/metricguard/ux/signal_classifier.py"),
        ]
    ok = True
    for name, path, suffix in checks:
        good = path.endswith(suffix) and path.startswith(ROOT)
        ok = ok and good
        print(f"[{tag}] {name}: {path} -> {'OK' if good else 'FAIL'}")
    if not ok:
        print(f"[{tag}] PROBE FAILED")
        sys.exit(1)
    print(f"[{tag}] PROBE OK")


def _child() -> None:
    probe("spawn-child")


if __name__ == "__main__":
    probe("parent")
    ctx = mp.get_context("spawn")
    p = ctx.Process(target=_child)
    p.start()
    p.join()
    if p.exitcode != 0:
        print(f"spawn-child exitcode={p.exitcode} FAILED")
        sys.exit(1)
    print("PROBE_ALL_OK")
'''


def _sha256(path: Path) -> str:
    h = hashlib.sha256()
    with open(path, "rb") as f:
        for chunk in iter(lambda: f.read(1 << 20), b""):
            h.update(chunk)
    return h.hexdigest()


def _git(repo: Path, *args: str) -> str:
    return subprocess.run(
        ["git", "-C", str(repo), *args],
        capture_output=True, text=True, check=True,
    ).stdout.strip()


def build_overlay(lib_src: Path, worktree: Path, scratch: Path,
                  log: list[str]) -> Path:
    """Copy the counted lib (never touched) and overlay tracked non-.py files
    from the pinned worktree as symlinks. Fail on collision or broken link."""
    lib = scratch / "lib"
    if lib.exists():
        shutil.rmtree(lib)
    shutil.copytree(lib_src, lib, symlinks=False)  # materialize stale links away
    # Scope: tracked non-.py files under metricguard/ ONLY (407 files — the
    # proven prior-driver overlay scope). A repo-wide ls-files walk pulls in
    # Reports/** which the lib never needs AND which contains tracked broken
    # symlinks (Obsidian hub links whose targets were archived) that fail the
    # follow-symlink existence check — the v5-r1 harness NO-GO.
    tracked = _git(worktree, "ls-files", "--", "metricguard").splitlines()
    non_py = [t for t in tracked if not t.endswith(".py")]
    linked = collisions = 0
    for rel in non_py:
        src = worktree / rel
        dst = lib / rel
        if not src.exists():          # tracked but absent (should not happen)
            raise RuntimeError(f"tracked file missing in worktree: {rel}")
        dst.parent.mkdir(parents=True, exist_ok=True)
        if dst.exists() or dst.is_symlink():
            dst.unlink()
            collisions += 1           # refreshed a stale copy/link, not fatal
        dst.symlink_to(src)
        linked += 1
    broken = [str(p) for p in lib.rglob("*")
              if p.is_symlink() and not p.exists()]
    if broken:
        raise RuntimeError(f"{len(broken)} broken symlinks in overlay: "
                           f"{broken[:5]}")
    log.append(f"overlay: {linked} non-.py files linked "
               f"({collisions} refreshed), 0 broken")
    return lib


def compare_pair(interp_json: Path, comp_json: Path, label: str,
                 lines: list[str], semantic_drift) -> bool:
    b = json.load(open(interp_json))
    a = json.load(open(comp_json))
    bf, af = b.get("findings", []), a.get("findings", [])
    be, ae = b.get("errors") or [], a.get("errors") or []
    lines.append(f"=== {label} (source=INTERPRETED, artifact=COMPILED) ===")
    lines.append(f"rows: interpreted={len(bf)} compiled={len(af)}  "
                 f"errors: interpreted={len(be)} compiled={len(ae)}")
    drifts = semantic_drift(bf, af, source_errors=be, artifact_errors=ae)
    lines.append(f"F6 semantic_drift: {len(drifts)} drift(s)")
    for d in drifts[:50]:
        lines.append(f"  DRIFT: {d}")
    cb = Counter(json.dumps(r, sort_keys=True) for r in bf)
    ca = Counter(json.dumps(r, sort_keys=True) for r in af)
    only_b, only_a = cb - ca, ca - cb
    strict = not only_b and not only_a
    if strict:
        lines.append("STRICT byte-level rows: IDENTICAL")
    else:
        lines.append(f"STRICT byte-level rows: {sum(only_b.values())} "
                     f"only-interpreted, {sum(only_a.values())} only-compiled")
        for row in list(only_b.elements())[:3] + list(only_a.elements())[:3]:
            r = json.loads(row)
            lines.append(f"  ROW {r.get('rule_id')} {r.get('file_path')}:"
                         f"{r.get('line_number')}")
    ok = not drifts and strict
    lines.append(f"VERDICT {label}: {'ZERO-DELTA' if ok else 'DELTA'}")
    return ok


def main(argv: list[str]) -> int:
    ap = argparse.ArgumentParser("f0_fixture_gate")
    ap.add_argument("--lib", default=os.environ.get("MG_F0_LIB"),
                    help="compiled F0 lib dir (default: $MG_F0_LIB)")
    ap.add_argument("--worktree", required=True,
                    help="pinned v5 worktree (source for BOTH sides)")
    ap.add_argument("--evidence-dir", required=True)
    ap.add_argument("--scratch", default=None,
                    help="scratch dir; MUST live under an allowlisted "
                         "absolute-output root — the scanner's --output "
                         "check (METRICGUARD_ALLOW_ABSOLUTE_OUTPUT=1) only "
                         "permits $TMPDIR//tmp//var/tmp/CI roots, NOT the "
                         "repo tree (default: mkdtemp under /tmp)")
    ap.add_argument("--budget-min", type=float, default=50.0,
                    help="hard wall budget; must be < the runner's 60-min "
                         "hook timeout so the cache restore always runs")
    ap.add_argument("--workers", default="10")
    ap.add_argument("--cs-ssa-binary", default=str(CS_SSA_DEFAULT))
    a = ap.parse_args(argv)
    if not a.lib:
        print("no --lib and no MG_F0_LIB", file=sys.stderr)
        return 2

    t_start = time.monotonic()
    lib_src = Path(a.lib).resolve()
    wt = Path(a.worktree).resolve()
    ev = Path(a.evidence_dir).resolve()
    ev.mkdir(parents=True, exist_ok=True)
    auto_scratch = a.scratch is None
    if auto_scratch:
        scratch = Path(tempfile.mkdtemp(prefix="mg-f0-fixture-gate-", dir="/tmp"))
    else:
        scratch = Path(a.scratch).resolve()
        scratch.mkdir(parents=True, exist_ok=True)
    report: list[str] = ["# F0 WIDENED COMPILED-FIXTURE GATE", ""]
    failures: list[str] = []

    wt_head = _git(wt, "rev-parse", "HEAD")
    wt_dirty = _git(wt, "status", "--porcelain")
    report.append(f"- worktree: `{wt}` @ `{wt_head}` "
                  f"({'DIRTY: ' + wt_dirty if wt_dirty else 'clean'})")
    if wt_dirty:
        failures.append("worktree dirty at gate time")
    report.append(f"- compiled lib source: `{lib_src}`")

    cs_bin = Path(a.cs_ssa_binary)
    if cs_bin.exists():
        report.append(f"- MG_CS_SSA_BINARY (both sides): `{cs_bin}` "
                      f"sha256 `{_sha256(cs_bin)[:16]}…`")
    else:
        report.append(f"- MG_CS_SSA_BINARY: `{cs_bin}` ABSENT -> C# SSA "
                      "skips on BOTH sides (symmetric; csharp_dfa still runs)")
        cs_bin = None

    def bail(reason: str) -> int:
        """Write the structured report even on an early failure — an opaque
        traceback in the hook's output_tail is not acceptable evidence."""
        failures.append(reason)
        report.append("")
        report.append("## GATE VERDICT: **FAIL**")
        for f in failures:
            report.append(f"- FAIL: {f}")
        (ev / "FIXTURE_GATE_REPORT.md").write_text("\n".join(report) + "\n")
        (ev / "FIXTURE_GATE_RESULTS.json").write_text(
            json.dumps({"verdict": "FAIL", "failures": failures}, indent=1))
        print("\n".join(report[-8:]))
        return 1

    # ---- scratch assets -------------------------------------------------- #
    try:
        lib = build_overlay(lib_src, wt, scratch, report)
    except (shutil.Error, OSError, RuntimeError,
            subprocess.CalledProcessError) as exc:
        return bail(f"overlay construction failed: {exc}")
    boot = scratch / "boot"
    boot.mkdir(exist_ok=True)
    (boot / "sitecustomize.py").write_text(SITECUSTOMIZE)
    probe_py = scratch / "probe_import_isolation.py"
    probe_py.write_text(PROBE)
    out = scratch / "out"
    out.mkdir(exist_ok=True)

    env_base = dict(os.environ)
    env_base.update({
        "PATH": f"{MAIN}/.venv/bin:" + os.environ.get("PATH", ""),
        "METRICGUARD_ALLOW_ABSOLUTE_OUTPUT": "1",
        "MG_FORCE_ENTERPRISE": "1",          # runner scrubs it; re-set here
        "MG_RAW_JSON": "1",
        "SSL_CERT_FILE": "/etc/ssl/cert.pem",
        "SEMGREP_SEND_METRICS": "off",
    })
    env_base.pop("MG_LICENSE_OFFLINE", None)
    if cs_bin:
        env_base["MG_CS_SSA_BINARY"] = str(cs_bin)

    def side_env(side: str) -> dict[str, str]:
        e = dict(env_base)
        root = lib if side == "compiled" else wt
        e["PYTHONPATH"] = f"{boot}:{root}"
        return e

    # ---- import-isolation probes (parent + spawn child, both sides) ------ #
    for side, root in (("compiled", lib), ("interpreted", wt)):
        p = subprocess.run(
            [str(VENV_PY), str(probe_py), str(root), side],
            env=side_env(side), capture_output=True, text=True, timeout=300,
        )
        (ev / f"probe_{side}.txt").write_text(p.stdout + p.stderr)
        if p.returncode != 0 or "PROBE_ALL_OK" not in p.stdout:
            failures.append(f"import-isolation probe FAILED ({side})")
        report.append(f"- probe {side}: "
                      f"{'PROBE_ALL_OK' if p.returncode == 0 else 'FAILED'}")

    # ---- serial scans, cold prescan cache, save/restore user cache ------- #
    cache = Path.home() / ".metricguard/prescan_cache"
    saved = Path.home() / ".metricguard/prescan_cache.f0gate_saved"
    cache_moved = False
    if cache.is_dir() and not saved.exists():
        cache.rename(saved)
        cache_moved = True
    results: dict[str, dict] = {}
    budget_hit = False
    try:
        for label, rel, lang in REPOS:
            if budget_hit:
                break
            repo = MAIN / rel
            pin = _git(repo, "rev-parse", "HEAD")
            dirty = _git(repo, "status", "--porcelain")
            results[label] = {"pin": pin, "dirty": bool(dirty), "lang": lang}
            report.append(f"- {label} ({lang}): `{rel}` @ `{pin[:12]}`"
                          f"{' DIRTY(pre-existing, same tree both sides)' if dirty else ''}")
            for side in ("compiled", "interpreted"):
                # Per-scan timeout = REMAINING budget, so total wall can never
                # exceed budget_min (< the runner's 60-min hook SIGKILL) and
                # the finally-restore + report always run.
                remaining = a.budget_min * 60 - (time.monotonic() - t_start)
                if remaining < 30:
                    failures.append(f"BUDGET EXCEEDED before {label}/{side}")
                    budget_hit = True
                    break
                shutil.rmtree(cache, ignore_errors=True)
                out_json = out / f"{label}_{side}.json"
                log = out / f"{label}_{side}.log"
                t0 = time.monotonic()
                try:
                    with open(log, "w") as lf:
                        proc = subprocess.run(
                            [str(VENV_PY), "-c",
                             "import sys; from metricguard.cli import main; "
                             "sys.exit(main(sys.argv[1:]))",
                             "scan", str(repo), "--workers", a.workers,
                             "--format", "json", "--output", str(out_json)],
                            cwd=str(lib if side == "compiled" else wt),
                            env=side_env(side), stderr=lf, stdout=lf,
                            timeout=remaining,
                        )
                    rc = proc.returncode
                except subprocess.TimeoutExpired:
                    rc = "TIMEOUT"
                    failures.append(f"{label}/{side}: scan TIMEOUT after "
                                    f"{remaining:.0f}s (remaining budget)")
                wall = time.monotonic() - t0
                results[label][side] = {"rc": rc, "wall_s": round(wall, 1)}
                report.append(f"    {side}: rc={rc} wall={wall:.0f}s")
                if not out_json.exists():
                    failures.append(f"{label}/{side}: no output written "
                                    f"(rc={rc}, see {log.name})")
    finally:
        shutil.rmtree(cache, ignore_errors=True)
        if cache_moved and saved.exists():
            saved.rename(cache)
            report.append("- user prescan cache restored")

    # ---- raw-evidence copy (scan logs + gzipped envelopes) ---------------- #
    raw_ev = ev / "raw"
    raw_ev.mkdir(exist_ok=True)
    for f in sorted(out.glob("*")):
        if f.suffix == ".json":
            with open(f, "rb") as src, gzip.open(raw_ev / (f.name + ".gz"), "wb") as dst:
                shutil.copyfileobj(src, dst)
        else:
            shutil.copy2(f, raw_ev / f.name)

    # ---- comparisons ----------------------------------------------------- #
    # Comparator imported from the PINNED WORKTREE (not the main checkout,
    # which may be mid-edit during the multi-hour counted run).
    sys.path.insert(0, str(wt))
    from scripts.factory.equivalence.compare import semantic_drift
    report.append("")
    for label, _rel, _lang in REPOS:
        ij = out / f"{label}_interpreted.json"
        cj = out / f"{label}_compiled.json"
        if not (ij.exists() and cj.exists()):
            if not any(label in f for f in failures):
                failures.append(f"{label}: missing scan output, no comparison")
            continue
        if not compare_pair(ij, cj, label, report, semantic_drift):
            failures.append(f"{label}: DELTA (see report)")

    verdict = "ZERO-DELTA (all repos)" if not failures else "FAIL"
    report.append("")
    report.append(f"## GATE VERDICT: **{verdict}**")
    for f in failures:
        report.append(f"- FAIL: {f}")
    report.append(f"\n- total wall: {(time.monotonic() - t_start) / 60:.1f} min")
    (ev / "FIXTURE_GATE_REPORT.md").write_text("\n".join(report) + "\n")
    (ev / "FIXTURE_GATE_RESULTS.json").write_text(
        json.dumps({"verdict": verdict, "failures": failures,
                    "results": results}, indent=1))
    print("\n".join(report[-12:]))
    if auto_scratch:
        shutil.rmtree(scratch, ignore_errors=True)
    return 0 if not failures else 1


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
