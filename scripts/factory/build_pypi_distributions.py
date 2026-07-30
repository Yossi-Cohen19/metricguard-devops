#!/usr/bin/env python3
"""Build + verify the PyPI-published distributions as PRODUCTION builds.

Why this exists
---------------
``metricguard/core/_build_info.py`` ships ``IS_PRODUCTION_BUILD = False`` so the
dev escape hatches stay live for the test suite and EC2 benchmarks. Three
security gates read that constant:

* ``MG_FORCE_ENTERPRISE`` refusal — :func:`metricguard.core.license.validate_license`
* ``MG_JWT_PUBLIC_KEY_PEM`` refusal — ``metricguard.core.license._resolve_public_key_pem``
* rulepack signature enforcement — ``metricguard.core.rulepack``

Two publish paths existed, and only one stamped the constant:

* the **counted release assembler** (``scripts/factory/wheel_assemble.py``)
  requires ``IS_PRODUCTION_BUILD: True`` in the F0 build-identity receipt before
  it will emit a platform-tagged compiled wheel;
* the **PyPI job** in ``.github/workflows/release.yml`` ran a bare
  ``python -m build`` on the unmodified checkout, so the published universal
  wheel carried ``IS_PRODUCTION_BUILD = False`` and
  ``pip install metricguard && MG_FORCE_ENTERPRISE=1 metricguard scan .``
  granted a full Enterprise ``LicenseState`` with no license and no payment.

The assembler cannot serve the PyPI path: it demands a counted-F0 compiled
``--lib-dir``, per-target native helper receipts, a frozen
``ARTIFACT_INPUT_LOCK`` plus its external file digest, and a strict
``--platform-tag`` (never ``any``). None of those exist on a GitHub-hosted
runner at tag time, and its output is the private compiled payload — a
different artifact contract from the portable ``py3-none-any`` pip wheel (see
``tests/test_package_data.py`` module docstring). So the PyPI path keeps
``python -m build``, but builds it from a source tree that has been stamped by
the **same hardened stamping implementation** the factory uses:
:func:`scripts.factory.embed_build_identity.embed_pre_freeze_identity`.

Build-time vs run-time
----------------------
``MG_PRODUCTION_BUILD=1`` engages the gate at RUN time only. Exporting it in a
CI job does nothing for the customer, because the customer's ``pip install``ed
package reads its own ``_build_info.py`` in the customer's own environment. The
flag therefore has to be stamped into the SOURCE that goes into the sdist and
the wheel — which is what ``build`` below does.

Invariants
----------
* The checked-out repository is never modified. The stamp is applied to a
  throwaway ``git archive`` extraction of the requested ref, so dev checkouts
  keep ``IS_PRODUCTION_BUILD = False`` and the test suite keeps its escape
  hatches. ``embed_build_identity`` independently refuses to stamp the checkout
  that contains it.
* ``python -m build`` produces the sdist first and then builds the wheel FROM
  that sdist, so both artifacts inherit the same stamped source.
* ``verify`` re-reads the built artifacts and additionally boots the wheel's own
  ``metricguard`` with ``MG_FORCE_ENTERPRISE=1`` to prove the refusal is live,
  not merely spelled correctly.

Usage
-----
    python scripts/factory/build_pypi_distributions.py build \
        --ref v1.9.1 --engine-version 1.9.1 --engine-commit <40hex> --out-dir dist

    python scripts/factory/build_pypi_distributions.py verify --dist-dir dist
"""

from __future__ import annotations

import argparse
import json
import os
import re
import subprocess
import sys
import tarfile
import tempfile
import zipfile
from pathlib import Path
from typing import Any

REPO_ROOT = Path(__file__).resolve().parents[2]
REL_BUILD_INFO = "metricguard/core/_build_info.py"

try:
    from scripts.factory.embed_build_identity import (
        BuildIdentityError,
        embed_pre_freeze_identity,
        validate_engine_commit,
        validate_engine_version,
    )
except ImportError:  # Direct execution with scripts/factory on sys.path.
    from embed_build_identity import (  # type: ignore[import-not-found,no-redef]
        BuildIdentityError,
        embed_pre_freeze_identity,
        validate_engine_commit,
        validate_engine_version,
    )

# The exact one-line literals `_build_info.py` must carry in a shipped artifact.
# `embed_pre_freeze_identity` stamps precisely these three and leaves the two
# artifact-family sentinels at their dev anchors (the offline-license input lock
# does not exist for a pip release).
PRODUCTION_FLAG_LINE = "IS_PRODUCTION_BUILD = True"
DEV_FLAG_LINE = "IS_PRODUCTION_BUILD = False"

_ENGINE_VERSION_LINE_RE = re.compile(r'^ENGINE_VERSION = "([^"]*)"$', re.MULTILINE)
_ENGINE_COMMIT_LINE_RE = re.compile(r'^ENGINE_COMMIT = "([^"]*)"$', re.MULTILINE)
_FLAG_ASSIGNMENT_RE = re.compile(r"^[^\S\r\n]*IS_PRODUCTION_BUILD[^\S\r\n]*=.*$", re.MULTILINE)

# The canonical checkout installs metricguard as a PEP 660 editable whose
# meta_path finder SHADOWS PYTHONPATH. Strip it in the probe subprocess or the
# probe silently measures the developer's working tree instead of the artifact.
_SITECUSTOMIZE = (
    "import sys\n"
    "def _is_editable_finder(f):\n"
    "    names = (\n"
    "        getattr(f, '__module__', '') or '',\n"
    "        getattr(f, '__name__', '') or '',\n"
    "        type(f).__module__ or '',\n"
    "        type(f).__name__ or '',\n"
    "    )\n"
    "    return any('editable' in n.lower() for n in names)\n"
    "sys.meta_path = [f for f in sys.meta_path if not _is_editable_finder(f)]\n"
)

_PROBE_MARKER = "MG_FORCE_ENTERPRISE_PROBE:"
_FORCE_ENTERPRISE_PROBE = (
    "import json\n"
    "from metricguard.core import _build_info\n"
    "from metricguard.core.license import validate_license\n"
    "state = validate_license()\n"
    "print("
    f"{_PROBE_MARKER!r}"
    " + json.dumps({\n"
    "    'build_info_file': _build_info.__file__,\n"
    "    'IS_PRODUCTION_BUILD': bool(_build_info.IS_PRODUCTION_BUILD),\n"
    "    'is_production_build': bool(_build_info.is_production_build()),\n"
    "    'tier': str(state.tier),\n"
    "    'deep_scan_allowed': bool(state.deep_scan_allowed),\n"
    "}))\n"
)

# Environment that must not leak into the probe: a stray license key, an
# already-engaged runtime override (that would mask an unstamped artifact), or a
# developer HOME holding a real license JWT.
_PROBE_STRIPPED_ENV = (
    "MG_PRODUCTION_BUILD",
    "MG_LICENSE_KEY",
    "METRICGUARD_LICENSE_KEY",
    "MG_LICENSE_OFFLINE",
    "PYTHONPATH",
    "PYTHONHOME",
)


class ProductionBuildError(RuntimeError):
    """A distribution is not a production build, or cannot be proven to be one."""


# ─────────────────────────── artifact introspection ────────────────────────── #


def _sdist_build_info_member(names: list[str]) -> str:
    matches = [n for n in names if n.split("/", 1)[-1] == REL_BUILD_INFO]
    if len(matches) != 1:
        raise ProductionBuildError(
            f"sdist must contain exactly one {REL_BUILD_INFO}, found {matches}"
        )
    return matches[0]


def build_info_source_from_wheel(wheel_path: Path) -> str | None:
    """Return the wheel's ``_build_info.py`` text, or ``None`` when compiled.

    The F4 platform-tagged wheel ships compiled ``.abi3.so`` modules with no
    ``.py`` source for compiled modules; ``None`` tells the caller to fall back
    to the assembler's own receipt-level guarantee.
    """
    with zipfile.ZipFile(wheel_path) as zf:
        names = zf.namelist()
        if REL_BUILD_INFO in names:
            return zf.read(REL_BUILD_INFO).decode("utf-8")
        compiled = [
            n
            for n in names
            if n.startswith("metricguard/core/_build_info.") and n.endswith(".so")
        ]
        if not compiled:
            raise ProductionBuildError(
                f"wheel {wheel_path.name} ships neither {REL_BUILD_INFO} nor a "
                "compiled metricguard/core/_build_info*.so"
            )
    return None


def build_info_source_from_sdist(sdist_path: Path) -> str:
    with tarfile.open(sdist_path) as tf:
        member = _sdist_build_info_member(tf.getnames())
        extracted = tf.extractfile(member)
        if extracted is None:
            raise ProductionBuildError(f"cannot read {member} from {sdist_path.name}")
        return extracted.read().decode("utf-8")


def flag_assignment_lines(text: str) -> list[str]:
    """Return every ``IS_PRODUCTION_BUILD = …`` ASSIGNMENT line in ``text``.

    Substring matching is not usable here: ``_build_info.py``'s own docstring
    quotes both spellings while documenting the release rewrite, so a naive
    ``"IS_PRODUCTION_BUILD = True" in text`` reads a comment as the constant.
    """
    return _FLAG_ASSIGNMENT_RE.findall(text)


def assert_production_build_info(
    text: str,
    *,
    label: str,
    engine_version: str | None = None,
    engine_commit: str | None = None,
) -> dict[str, Any]:
    """Require the engaged one-line production stamp; return what was observed."""
    assignments = flag_assignment_lines(text)
    if len(assignments) != 1:
        raise ProductionBuildError(
            f"{label}: expected exactly one IS_PRODUCTION_BUILD assignment, "
            f"found {len(assignments)}: {assignments}"
        )
    if assignments[0] != PRODUCTION_FLAG_LINE:
        raise ProductionBuildError(
            f"{label}: {REL_BUILD_INFO} carries {assignments[0]!r}; a published "
            f"artifact MUST carry {PRODUCTION_FLAG_LINE!r}. The three dev escape "
            "hatches (MG_FORCE_ENTERPRISE, MG_JWT_PUBLIC_KEY_PEM, rulepack "
            "signature enforcement) are disengaged in this artifact."
        )
    version_match = _ENGINE_VERSION_LINE_RE.search(text)
    commit_match = _ENGINE_COMMIT_LINE_RE.search(text)
    observed = {
        "IS_PRODUCTION_BUILD": True,
        "ENGINE_VERSION": version_match.group(1) if version_match else None,
        "ENGINE_COMMIT": commit_match.group(1) if commit_match else None,
    }
    if not observed["ENGINE_VERSION"]:
        raise ProductionBuildError(f"{label}: ENGINE_VERSION is not stamped")
    if not observed["ENGINE_COMMIT"]:
        raise ProductionBuildError(f"{label}: ENGINE_COMMIT is not stamped")
    if engine_version is not None and observed["ENGINE_VERSION"] != engine_version:
        raise ProductionBuildError(
            f"{label}: ENGINE_VERSION is {observed['ENGINE_VERSION']!r}, "
            f"expected {engine_version!r}"
        )
    if engine_commit is not None and observed["ENGINE_COMMIT"] != engine_commit.lower():
        raise ProductionBuildError(
            f"{label}: ENGINE_COMMIT is {observed['ENGINE_COMMIT']!r}, "
            f"expected {engine_commit.lower()!r}"
        )
    return observed


# ──────────────────────── behavioural refusal probe ────────────────────────── #


def probe_force_enterprise(package_root: Path, *, timeout: int = 180) -> dict[str, Any]:
    """Import ``metricguard`` from ``package_root`` under ``MG_FORCE_ENTERPRISE=1``.

    Returns the probe's observations. The caller decides whether the resulting
    tier is the expected one — the same probe is used as a positive control
    against a dev source tree (which MUST return Enterprise) so a vacuous probe
    cannot pass the production assertion.
    """
    root = package_root.resolve()
    with tempfile.TemporaryDirectory(prefix="mg-force-ent-probe-") as td:
        scratch = Path(td)
        support = scratch / "support"
        support.mkdir()
        (support / "sitecustomize.py").write_text(_SITECUSTOMIZE, encoding="utf-8")
        home = scratch / "home"
        home.mkdir()

        env = dict(os.environ)
        for name in _PROBE_STRIPPED_ENV:
            env.pop(name, None)
        env["PYTHONPATH"] = os.pathsep.join([str(support), str(root)])
        env["MG_FORCE_ENTERPRISE"] = "1"
        env["HOME"] = str(home)
        env["USERPROFILE"] = str(home)
        env["PYTHONDONTWRITEBYTECODE"] = "1"

        proc = subprocess.run(
            [sys.executable, "-c", _FORCE_ENTERPRISE_PROBE],
            # `python -c` puts cwd on sys.path[0]; point it at the artifact root
            # so even that entry resolves the artifact's own package.
            cwd=str(root),
            env=env,
            capture_output=True,
            text=True,
            timeout=timeout,
        )
    if proc.returncode != 0:
        raise ProductionBuildError(
            "MG_FORCE_ENTERPRISE probe failed to run against "
            f"{root}: rc={proc.returncode}\nstdout:\n{proc.stdout}\nstderr:\n{proc.stderr}"
        )
    lines = [ln for ln in proc.stdout.splitlines() if ln.startswith(_PROBE_MARKER)]
    if len(lines) != 1:
        raise ProductionBuildError(
            f"MG_FORCE_ENTERPRISE probe produced no single result line: {proc.stdout!r}"
        )
    result: dict[str, Any] = json.loads(lines[0][len(_PROBE_MARKER) :])
    observed_file = Path(str(result["build_info_file"])).resolve()
    if root not in observed_file.parents:
        raise ProductionBuildError(
            "MG_FORCE_ENTERPRISE probe imported the wrong metricguard: "
            f"{observed_file} is not under {root}"
        )
    result["stderr"] = proc.stderr
    return result


def _extract_wheel(wheel_path: Path, dest: Path) -> None:
    """Extract a wheel with every member path validated against ``dest``.

    Explicit per-member extraction (rather than ``extractall``) so a crafted or
    corrupted archive cannot write outside the scratch root.
    """
    dest.mkdir(parents=True, exist_ok=True)
    resolved_dest = dest.resolve()
    with zipfile.ZipFile(wheel_path) as zf:
        for info in zf.infolist():
            name = info.filename
            if name.startswith("/") or ".." in Path(name).parts:
                raise ProductionBuildError(f"unsafe wheel member path: {name!r}")
            target = (resolved_dest / name).resolve()
            if resolved_dest not in target.parents:
                raise ProductionBuildError(f"wheel member escapes the root: {name!r}")
            if info.is_dir():
                target.mkdir(parents=True, exist_ok=True)
                continue
            target.parent.mkdir(parents=True, exist_ok=True)
            with zf.open(info) as src:
                target.write_bytes(src.read())


def assert_wheel_refuses_force_enterprise(
    wheel_path: Path, *, timeout: int = 180
) -> dict[str, Any]:
    """Unpack the wheel and prove ``MG_FORCE_ENTERPRISE=1`` is refused by it."""
    with tempfile.TemporaryDirectory(prefix="mg-wheel-probe-") as td:
        root = Path(td) / "site"
        _extract_wheel(wheel_path, root)
        result = probe_force_enterprise(root, timeout=timeout)
    if result["IS_PRODUCTION_BUILD"] is not True:
        raise ProductionBuildError(
            f"{wheel_path.name}: runtime IS_PRODUCTION_BUILD is "
            f"{result['IS_PRODUCTION_BUILD']!r}, expected True"
        )
    if result["is_production_build"] is not True:
        raise ProductionBuildError(
            f"{wheel_path.name}: is_production_build() returned "
            f"{result['is_production_build']!r}, expected True"
        )
    if str(result["tier"]).lower() == "enterprise":
        raise ProductionBuildError(
            f"{wheel_path.name}: MG_FORCE_ENTERPRISE=1 granted tier "
            f"{result['tier']!r} with no license — the release/money path is open."
        )
    # Pin that the gate FIRED, not merely that the tier happened to be
    # non-Enterprise for some unrelated reason. `validate_license` logs this at
    # error level exactly when `is_production_build()` refuses the override.
    if "not accepted in this build" not in str(result.get("stderr", "")):
        raise ProductionBuildError(
            f"{wheel_path.name}: MG_FORCE_ENTERPRISE=1 did not produce the "
            "production refusal message; the gate did not fire. stderr:\n"
            f"{result.get('stderr')}"
        )
    return result


# ──────────────────────────── discovery + verify ───────────────────────────── #


def locate_distributions(dist_dir: Path) -> tuple[Path, Path]:
    """Return ``(sdist, wheel)`` from ``dist_dir``, requiring exactly one each."""
    wheels = sorted(dist_dir.glob("*.whl"))
    sdists = sorted(dist_dir.glob("*.tar.gz"))
    if len(wheels) != 1:
        raise ProductionBuildError(f"expected exactly one wheel in {dist_dir}, got {wheels}")
    if len(sdists) != 1:
        raise ProductionBuildError(f"expected exactly one sdist in {dist_dir}, got {sdists}")
    return sdists[0], wheels[0]


def verify_distributions(
    dist_dir: Path,
    *,
    engine_version: str | None = None,
    engine_commit: str | None = None,
    runtime_check: bool = True,
) -> dict[str, Any]:
    """Prove every artifact in ``dist_dir`` is a production build."""
    sdist, wheel = locate_distributions(dist_dir)
    report: dict[str, Any] = {
        "record": "PYPI_PRODUCTION_BUILD_VERIFICATION",
        "dist_dir": str(dist_dir),
        "sdist": sdist.name,
        "wheel": wheel.name,
    }

    report["sdist_build_info"] = assert_production_build_info(
        build_info_source_from_sdist(sdist),
        label=f"sdist {sdist.name}",
        engine_version=engine_version,
        engine_commit=engine_commit,
    )

    wheel_text = build_info_source_from_wheel(wheel)
    if wheel_text is None:
        # Compiled (F4) wheel: the stamped constant is inside the .abi3.so, so
        # this tool cannot read it. A hard gate must never emit a self-declared
        # pass, so refuse instead of asserting the assembler did its job — the
        # compiled path is gated by wheel_assemble.py's own build-identity
        # receipt check and must be verified THERE, with the receipt in hand.
        raise ProductionBuildError(
            f"{wheel.name}: compiled wheel — metricguard/core/_build_info.py is "
            "inside the .abi3.so and cannot be read here. Refusing to "
            "self-certify: verify the compiled path through "
            "scripts/factory/wheel_assemble.py against its F0 build-identity "
            "receipt. This tool gates the PyPI universal wheel only."
        )

    report["wheel_build_info"] = assert_production_build_info(
        wheel_text,
        label=f"wheel {wheel.name}",
        engine_version=engine_version,
        engine_commit=engine_commit,
    )
    if runtime_check:
        report["wheel_force_enterprise_probe"] = assert_wheel_refuses_force_enterprise(wheel)
    else:
        report["wheel_force_enterprise_probe"] = "skipped: --skip-runtime-check"
    return report


# ─────────────────────────────────── build ─────────────────────────────────── #


def _extract_ref(ref: str, dest: Path) -> None:
    """Materialise ``ref`` from the repository into ``dest`` (tracked files only)."""
    dest.mkdir(parents=True, exist_ok=True)
    archive = dest.parent / "source.tar"
    subprocess.run(
        ["git", "-C", str(REPO_ROOT), "archive", "--format=tar", "--output", str(archive), ref],
        check=True,
    )
    try:
        subprocess.run(["tar", "-x", "-C", str(dest), "-f", str(archive)], check=True)
    finally:
        archive.unlink(missing_ok=True)


def build_distributions(
    *,
    ref: str,
    engine_version: str,
    engine_commit: str,
    out_dir: Path,
    no_isolation: bool = False,
    runtime_check: bool = True,
) -> dict[str, Any]:
    """Stamp a throwaway tree at ``ref`` and build the production sdist + wheel."""
    version = validate_engine_version(engine_version)
    commit = validate_engine_commit(engine_commit)
    out_dir = out_dir.resolve()
    out_dir.mkdir(parents=True, exist_ok=True)
    stale = sorted(out_dir.glob("*.whl")) + sorted(out_dir.glob("*.tar.gz"))
    if stale:
        raise ProductionBuildError(
            f"{out_dir} already holds distributions {[p.name for p in stale]}; refusing "
            "to build into a dirty output directory (a stale dev-flag artifact could be "
            "published instead of this build)"
        )

    with tempfile.TemporaryDirectory(prefix="mg-pypi-release-") as td:
        tree = Path(td) / "src"
        _extract_ref(ref, tree)
        record = embed_pre_freeze_identity(
            tree, engine_version=version, engine_commit=commit
        )
        stamped = (tree / REL_BUILD_INFO).read_text(encoding="utf-8")
        assert_production_build_info(
            stamped,
            label=f"staged tree {tree}",
            engine_version=version,
            engine_commit=commit,
        )
        cmd = [sys.executable, "-m", "build", "--outdir", str(out_dir)]
        if no_isolation:
            cmd.append("--no-isolation")
        subprocess.run(cmd, cwd=str(tree), check=True)

    # Belt and braces: the checkout this tool runs from must be untouched.
    # A substring check is vacuous here — the dev-flag literal also appears in
    # the module docstring and the sed-recipe comment, so only the actual
    # assignment line proves the checkout state.
    checkout_build_info = (REPO_ROOT / REL_BUILD_INFO).read_text(encoding="utf-8")
    if flag_assignment_lines(checkout_build_info) != [DEV_FLAG_LINE]:
        raise ProductionBuildError(
            f"{REPO_ROOT / REL_BUILD_INFO} assignment no longer reads "
            f"{DEV_FLAG_LINE!r}; the build must never stamp the working checkout"
        )

    report = verify_distributions(
        out_dir,
        engine_version=version,
        engine_commit=commit,
        runtime_check=runtime_check,
    )
    report["embed_record"] = record
    report["ref"] = ref
    return report


# ──────────────────────────────────── CLI ──────────────────────────────────── #


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    sub = parser.add_subparsers(dest="command", required=True)

    build_cmd = sub.add_parser("build", help="build the production sdist + wheel")
    build_cmd.add_argument("--ref", default="HEAD", help="git ref to publish (default HEAD)")
    build_cmd.add_argument("--engine-version", required=True, help="canonical PEP 440 version")
    build_cmd.add_argument("--engine-commit", required=True, help="full 40-hex commit")
    build_cmd.add_argument("--out-dir", type=Path, default=REPO_ROOT / "dist")
    build_cmd.add_argument(
        "--no-isolation",
        action="store_true",
        help="pass --no-isolation to python -m build (offline verification)",
    )
    build_cmd.add_argument("--skip-runtime-check", action="store_true")
    build_cmd.add_argument("--report", type=Path, default=None)

    verify_cmd = sub.add_parser("verify", help="verify already-built distributions")
    verify_cmd.add_argument("--dist-dir", type=Path, default=REPO_ROOT / "dist")
    verify_cmd.add_argument("--engine-version", default=None)
    verify_cmd.add_argument("--engine-commit", default=None)
    verify_cmd.add_argument(
        "--skip-runtime-check",
        action="store_true",
        help="static stamp check only (for jobs without the runtime dependencies)",
    )
    verify_cmd.add_argument("--report", type=Path, default=None)

    args = parser.parse_args(argv)
    try:
        if args.command == "build":
            report = build_distributions(
                ref=args.ref,
                engine_version=args.engine_version,
                engine_commit=args.engine_commit,
                out_dir=args.out_dir,
                no_isolation=args.no_isolation,
                runtime_check=not args.skip_runtime_check,
            )
        else:
            report = verify_distributions(
                args.dist_dir,
                engine_version=args.engine_version,
                engine_commit=args.engine_commit,
                runtime_check=not args.skip_runtime_check,
            )
    except (ProductionBuildError, BuildIdentityError) as exc:
        print(f"build_pypi_distributions: ERROR: {exc}", file=sys.stderr)
        return 2
    except subprocess.CalledProcessError as exc:
        print(f"build_pypi_distributions: ERROR: {exc}", file=sys.stderr)
        return 3

    text = json.dumps(report, indent=2, sort_keys=True)
    print(text)
    if args.report is not None:
        args.report.parent.mkdir(parents=True, exist_ok=True)
        args.report.write_text(text + "\n", encoding="utf-8")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
