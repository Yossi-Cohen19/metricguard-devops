#!/usr/bin/env python3
"""Generate + prove a per-RID ``packages.lock.json`` for the C# SSA helper.

The counted helper build (``build_post_lock_helper._csharp_build``) restores
``MgCsSsa.csproj`` with ``--locked-mode`` against the verified offline NuGet
bundle, so it requires a ``packages.lock.json`` that was produced against that
exact feed + RID + pinned SDK. ``build_offline_dependency_bundle.py`` resolves
the feed but never wrote the lock (D-37 ninth-seam gap), so this tool produces
it out of band, on the pinned toolchain, one RID at a time.

Contract fidelity is the whole point: the restore invocation here is a
byte-for-byte mirror of ``_csharp_build``'s restore (same ``--source`` feed,
``--runtime`` RID, ``--packages`` dir, ``--configfile`` single ``phase3-local``
source, ``-p:NuGetAudit=false``, pinned ``global.json`` SDK, empty
``Directory.Build.props``/``targets``/``Directory.Packages.props``), differing
only in that pass one WRITES the lock (``-p:RestorePackagesWithLockFile=true``,
no ``--locked-mode``) and pass two PROVES it (``--locked-mode``, exactly the
helper's command). The generated lock is then validated against the helper's own
``_valid_packages_lock_structure`` for the expected RID before it is accepted.

Runs network-connected is NOT required: the feed is a complete offline closure,
so both passes are fully offline. Never run on a counted runner.
"""

from __future__ import annotations

import argparse
import hashlib
import json
import os
import shutil
import subprocess
import sys
import tempfile
from pathlib import Path
from xml.sax.saxutils import quoteattr as xml_quoteattr

# Reuse the helper's own structure validator so a lock this tool blesses is one
# the counted build will accept — never a second, drifting copy of the rule.
# The import can be unavailable on an old interpreter (the linux runners carry
# only system python 3.9, while build_post_lock_helper needs tomllib/3.11+). In
# that case the structure PRE-check is skipped with a loud note; the authoritative
# gates still hold: the `--locked-mode` restore proof runs regardless, and the
# lock is re-validated with the real helper on the provisioning host after
# transfer. `except Exception` (not just ImportError) so a transitive
# ModuleNotFoundError inside the helper is tolerated too.
_valid_packages_lock_structure = None  # type: ignore[assignment]
try:
    from scripts.factory.build_post_lock_helper import (  # type: ignore[no-redef]
        _valid_packages_lock_structure,
    )
except Exception:  # noqa: BLE001 — see note above
    try:
        sys.path.insert(0, str(Path(__file__).resolve().parent))
        from build_post_lock_helper import (  # type: ignore[no-redef]
            _valid_packages_lock_structure,
        )
    except Exception:  # noqa: BLE001
        _valid_packages_lock_structure = None  # type: ignore[assignment]

# The two modes the helper restore contract fixes (build_post_lock_helper.py
# :808-823). Kept here as one place so a drift is a visible diff.
_NUGET_AUDIT_OFF = "-p:NuGetAudit=false"


class LockGenError(RuntimeError):
    pass


def _sha256(path: Path) -> str:
    digest = hashlib.sha256()
    with path.open("rb") as handle:
        while chunk := handle.read(1024 * 1024):
            digest.update(chunk)
    return digest.hexdigest()


def _dotnet_root_and_sdk(dotnet: Path) -> tuple[Path, str, Path]:
    """(DOTNET_ROOT, sole SDK version, sdk/<ver>/Sdks) mirroring _csharp_build.

    The helper takes ``tools['dotnet'].parent`` as DOTNET_ROOT and requires the
    ``sdk`` sibling to contain exactly one canonical version. We honor the same
    invariant so the lock is pinned to the same SDK the counted build uses.
    """
    root = dotnet.parent
    sdk_root = root / "sdk"
    if not sdk_root.is_dir():
        raise LockGenError(f"no sdk/ sibling next to {dotnet}")
    versions = sorted(p for p in sdk_root.iterdir() if p.is_dir())
    if len(versions) != 1:
        raise LockGenError(
            f"pinned dotnet must carry exactly one SDK version, found {len(versions)}"
        )
    sdk = versions[0]
    sdks = sdk / "Sdks"
    if not sdks.is_dir():
        raise LockGenError(f"locked MSBuild SDK resolver root missing: {sdks}")
    return root, sdk.name, sdks


def _run(argv: list[str], *, cwd: Path, env: dict[str, str], label: str) -> None:
    print(f"[lockgen] {label}: {' '.join(argv)}", flush=True)
    completed = subprocess.run(
        argv, cwd=str(cwd), env=env, capture_output=True, text=True, check=False
    )
    if completed.returncode != 0:
        tail = (completed.stderr or completed.stdout or "").strip()[-4000:]
        raise LockGenError(f"{label} failed (exit {completed.returncode}):\n{tail}")


def _restore_env(*, dotnet_root: Path, sdks: Path, build_root: Path, epoch: int) -> dict[str, str]:
    packages = build_root / "nuget-packages"
    http_cache = build_root / "nuget-http-cache"
    plugins_cache = build_root / "nuget-plugins-cache"
    dotnet_home = build_root / "dotnet-home"
    bundle_extract = build_root / "dotnet-bundle"
    for directory in (packages, http_cache, plugins_cache, dotnet_home, bundle_extract):
        directory.mkdir(mode=0o700, exist_ok=True)
    return {
        "PATH": os.pathsep.join([str(dotnet_root), "/usr/bin", "/bin"]),
        "SOURCE_DATE_EPOCH": str(epoch),
        "PYTHONHASHSEED": "0",
        "TZ": "UTC",
        "LC_ALL": "C",
        "LANG": "C",
        "MG_PHASE3_NETWORK_ISOLATED": "1",
        "DOTNET_ROOT": str(dotnet_root),
        "DOTNET_CLI_HOME": str(dotnet_home),
        "DOTNET_CLI_TELEMETRY_OPTOUT": "1",
        "DOTNET_MULTILEVEL_LOOKUP": "0",
        "DOTNET_NOLOGO": "1",
        "DOTNET_SKIP_FIRST_TIME_EXPERIENCE": "1",
        # The x86_64 SDK's workload integrity check trips under Rosetta on an
        # arm64 host (osx-x64 lock generation). The check is a muxer startup
        # integrity gate over workload manifest files; it has no bearing on
        # NuGet package resolution, which is a deterministic function of
        # SDK-version + feed + RID and therefore identical to a native x86 run.
        # Skipping it lets the osx-x64 lock be produced (and proved via
        # --locked-mode) off the pinned x86 tree; the native x86 mac re-proves
        # it end to end during the counted build's execute-helper csharp_ssa.
        "DOTNET_SKIP_WORKLOAD_INTEGRITY_CHECK": "1",
        "DOTNET_BUNDLE_EXTRACT_BASE_DIR": str(bundle_extract),
        "MSBuildSDKsPath": str(sdks),
        "NUGET_HTTP_CACHE_PATH": str(http_cache),
        "NUGET_PACKAGES": str(packages),
        "NUGET_PLUGINS_CACHE_PATH": str(plugins_cache),
    }


def generate(
    *,
    dotnet: Path,
    feed: Path,
    rid: str,
    csproj: Path,
    out: Path,
    epoch: int,
    workdir: Path | None,
) -> dict[str, object]:
    dotnet_root, sdk_version, sdks = _dotnet_root_and_sdk(dotnet)
    if not (feed.is_dir()):
        raise LockGenError(f"feed root is not a directory: {feed}")

    context = tempfile.mkdtemp(prefix="mg-lockgen-", dir=str(workdir) if workdir else None)
    try:
        base = Path(context).resolve()
        project = base / "project"
        build_root = base / "build"
        project.mkdir(mode=0o700)
        build_root.mkdir(mode=0o700)

        scratch_csproj = project / csproj.name
        shutil.copy2(csproj, scratch_csproj)

        # global.json pinning the sole SDK, exactly as _csharp_build writes it.
        (project / "global.json").write_text(
            json.dumps(
                {"sdk": {"allowPrerelease": False, "rollForward": "disable", "version": sdk_version}},
                sort_keys=True,
                separators=(",", ":"),
            )
            + "\n",
            encoding="utf-8",
        )
        for name in ("Directory.Build.props", "Directory.Build.targets", "Directory.Packages.props"):
            (base / name).write_text("<Project />\n", encoding="utf-8")

        config = build_root / "NuGet.Config"
        config.write_text(
            "<?xml version=\"1.0\" encoding=\"utf-8\"?>\n"
            "<configuration>\n"
            "  <packageSources>\n"
            "    <clear />\n"
            f"    <add key=\"phase3-local\" value={xml_quoteattr(str(feed))} />\n"
            "  </packageSources>\n"
            "</configuration>\n",
            encoding="utf-8",
        )

        env = _restore_env(dotnet_root=dotnet_root, sdks=sdks, build_root=build_root, epoch=epoch)

        common = [
            str(dotnet), "restore", scratch_csproj.name,
            "--source", str(feed),
            "--runtime", rid,
            "--packages", str(build_root / "nuget-packages"),
            "--no-http-cache",
            "--configfile", str(config),
            _NUGET_AUDIT_OFF,
        ]

        # Pass 1 — WRITE the lock (no --locked-mode).
        _run(
            [*common, "-p:RestorePackagesWithLockFile=true"],
            cwd=project, env=env, label=f"restore+write-lock ({rid})",
        )
        produced = project / "packages.lock.json"
        if not produced.is_file():
            raise LockGenError("restore did not write packages.lock.json")

        # Validate structure against the helper's own rule BEFORE the proof —
        # when the validator is importable (skipped on the 3.9-only runners;
        # re-validated on the provisioning host after transfer).
        value = json.loads(produced.read_bytes())
        if _valid_packages_lock_structure is not None:
            if not _valid_packages_lock_structure(value, expected_rid=rid):
                raise LockGenError(
                    f"generated lock fails _valid_packages_lock_structure for RID {rid!r}"
                )
            structure_checked = True
        else:
            print(
                "[lockgen] NOTE: build_post_lock_helper unavailable (old interpreter); "
                "structure PRE-check skipped — relying on --locked-mode proof + "
                "post-transfer validation on the provisioning host.",
                flush=True,
            )
            structure_checked = False

        # Pass 2 — PROVE with --locked-mode, the helper's exact command shape.
        # Fresh packages dir so the proof cannot pass on pass-1 residue.
        proof_packages = build_root / "nuget-packages-proof"
        proof_packages.mkdir(mode=0o700)
        proof_env = dict(env)
        proof_env["NUGET_PACKAGES"] = str(proof_packages)
        _run(
            [
                str(dotnet), "restore", scratch_csproj.name,
                "--locked-mode",
                "--source", str(feed),
                "--runtime", rid,
                "--packages", str(proof_packages),
                "--no-http-cache",
                "--configfile", str(config),
                _NUGET_AUDIT_OFF,
            ],
            cwd=project, env=proof_env, label=f"restore --locked-mode PROOF ({rid})",
        )

        out.parent.mkdir(parents=True, exist_ok=True)
        shutil.copyfile(produced, out)
        digest = _sha256(out)
        version = value["version"] if isinstance(value, dict) else None
        rid_targets = sorted(
            name for name in value
            if isinstance(name, str) and name.rpartition("/")[2] == rid and name.rpartition("/")[0]
        ) if isinstance(value, dict) and version == 3 else []
        return {
            "rid": rid,
            "out": str(out),
            "sha256": digest,
            "size": out.stat().st_size,
            "lock_version": version,
            "sdk_version": sdk_version,
            "rid_qualified_targets": rid_targets,
            "structure_valid": structure_checked,
            "structure_precheck": "helper" if structure_checked else "skipped-old-interpreter",
            "locked_mode_proof": "PASS",
        }
    finally:
        shutil.rmtree(context, ignore_errors=True)


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--dotnet", type=Path, required=True, help="pinned dotnet executable (SDK 10.0.302)")
    parser.add_argument("--feed", type=Path, required=True, help="extracted offline NuGet feed root (dependency_root)")
    parser.add_argument("--rid", required=True, choices=["linux-x64", "linux-arm64", "osx-x64", "osx-arm64"])
    parser.add_argument("--csproj", type=Path,
                        default=Path("metricguard/scanners/deep_scan/csharp/MgCsSsa.csproj"))
    parser.add_argument("--out", type=Path, required=True, help="destination for the generated packages.lock.json")
    parser.add_argument("--source-date-epoch", type=int,
                        default=int(os.environ.get("SOURCE_DATE_EPOCH", "1784764787")))
    parser.add_argument("--workdir", type=Path, default=None, help="scratch parent (defaults to system temp)")
    parser.add_argument("--summary-json", type=Path, default=None)
    args = parser.parse_args(argv)

    summary = generate(
        dotnet=args.dotnet.resolve(),
        feed=args.feed.resolve(),
        rid=args.rid,
        csproj=args.csproj.resolve(),
        out=args.out.resolve(),
        epoch=args.source_date_epoch,
        workdir=args.workdir.resolve() if args.workdir else None,
    )
    print(json.dumps(summary, indent=2))
    if args.summary_json:
        args.summary_json.write_text(json.dumps(summary, indent=2) + "\n")
    return 0


if __name__ == "__main__":
    try:
        sys.exit(main())
    except LockGenError as error:
        print(f"[lockgen] FAILED: {error}", file=sys.stderr)
        sys.exit(1)
