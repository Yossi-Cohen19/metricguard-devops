"""Produce the 8 commitment-style runner attestations + their identities.

One attestation per (platform, replica) over the 4 counted-fleet platforms.
Every material identity is consumed from the provisioning evidence — never
re-declared by hand:

- toolchain trees + wheelhouse tree: the provisioning ``identities.json``
  (linux: measured on the EC2 leg; darwin: measured by
  ``stage_darwin_toolchains.sh`` on this host);
- wheelhouse archive identity: a deterministic tar built here from the
  extracted wheelhouse tree (the runner stages exactly this archive);
- fixture bundle: the fixture-repositories identity JSON (deterministic
  producer output);
- dependency bundles: the committed ``factory/dependency-bundles``
  manifests, projected through ``bundle_identity`` — the same projection
  ``materialize_offline_inputs`` compares against;
- AMI pins: the launcher-recorded ``ami.json`` (linux) / the fleet plan
  (darwin); ``recipe_sha256`` binds the boot-time staging recipe doc.

``runner_image_id = SHA256(canonical attestation)`` feeds the lock's
``immutable_bases`` (kind ``aws-ami``) — the commitment the counted runner
must reproduce byte-for-byte at ``/etc/metricguard/phase3/
runner-attestation.json``.
"""

from __future__ import annotations

import argparse
import hashlib
import json
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))

import offline_dependency_bundle as odb
from build_fixture_repositories_bundle import (
    _tree_entries,
    _write_deterministic_tar_with_directories,
)

PLATFORMS = ("linux/amd64", "linux/arm64", "darwin/arm64", "darwin/amd64")
REPLICAS = ("a", "b")
NUGET_RID = {
    "linux/amd64": "linux-x64",
    "linux/arm64": "linux-arm64",
    "darwin/arm64": "osx-arm64",
    "darwin/amd64": "osx-x64",
}
SHARED_BUNDLES = ("go-modcache", "java-maven-repository", "typescript-node-modules")
_ALLOWED_TARGETS = {
    "linux/amd64": ("oci-linux-amd64", "wheel-manylinux_2_28_x86_64"),
    "linux/arm64": ("oci-linux-arm64", "wheel-manylinux_2_28_aarch64"),
    "darwin/amd64": ("wheel-macosx_15_0_x86_64",),
    "darwin/arm64": ("wheel-macosx_14_0_arm64",),
}


def _builder_id(platform: str, replica: str) -> str:
    return f"mg-phase3-{platform.replace('/', '-')}-{replica}"


def _wheelhouse_bundle_identity(tree: Path, out_archive: Path, *, epoch: int) -> odb.BundleIdentity:
    entries = _tree_entries(tree)
    out_archive.parent.mkdir(parents=True, exist_ok=True)
    if out_archive.exists():
        out_archive.unlink()
    _write_deterministic_tar_with_directories(tree, entries, out_archive, epoch=epoch)
    measured = odb.compute_tree_identity(tree.resolve())
    digest = hashlib.sha256(out_archive.read_bytes()).hexdigest()
    return odb.BundleIdentity(
        name="wheelhouse",
        archive_sha256=digest,
        archive_size=out_archive.stat().st_size,
        tree_sha256=measured.tree_sha256,
        tree_file_count=measured.tree_file_count,
        tree_size=measured.tree_size,
    )


def _named_trees(raw: dict[str, dict[str, int | str]]) -> tuple[odb.NamedTreeIdentity, ...]:
    return tuple(
        odb.NamedTreeIdentity(
            name=name,
            tree_sha256=str(item["tree_sha256"]),
            tree_file_count=int(item["tree_file_count"]),
            tree_size=int(item["tree_size"]),
        )
        for name, item in sorted(raw.items())
    )


def _dependency_identities(checkout: Path, platform: str) -> tuple[odb.BundleIdentity, ...]:
    names = sorted(SHARED_BUNDLES + (f"csharp-nuget-feed-{NUGET_RID[platform]}",))
    identities = []
    for name in names:
        manifest = odb.load_bundle_manifest(
            checkout / "factory" / "dependency-bundles" / name / "bundle-manifest.json"
        )
        identities.append(odb.bundle_identity(manifest))
    return tuple(sorted(identities, key=lambda item: item.name))


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--checkout", type=Path, required=True)
    parser.add_argument("--linux-evidence", type=Path, required=True,
                        help="dir with amd64/ arm64/ each holding identities.json, ami.json and wheelhouse/tree")
    parser.add_argument("--darwin-root", type=Path, required=True,
                        help="stage_darwin_toolchains.sh out-root")
    parser.add_argument("--fixture-identity", type=Path, required=True)
    parser.add_argument("--mac-ami", action="append", default=[],
                        help="darwin AMI pin as arch=ami-id:owner:region (repeatable)")
    parser.add_argument(
        "--recipe", action="append", default=[], required=True,
        help="per-platform staging recipe as <platform>=<path>, e.g. "
             "linux/amd64=factory/runner-fleet/recipe-linux-amd64.md "
             "(one per counted-fleet platform; recipe_sha256 binds each "
             "attestation to its own arch's rendered recipe)")
    parser.add_argument("--source-date-epoch", type=int, required=True)
    parser.add_argument("--out", type=Path, required=True)
    args = parser.parse_args(argv)

    checkout = args.checkout.resolve()
    out = args.out.resolve()
    out.mkdir(parents=True, exist_ok=True)

    egress = checkout / "factory" / "runner-fleet" / "egress-policy.json"
    egress_sha = hashlib.sha256(egress.read_bytes()).hexdigest()
    recipe_sha: dict[str, str] = {}
    for spec in args.recipe:
        platform, _, path = spec.partition("=")
        if platform not in PLATFORMS:
            parser.error(f"--recipe platform {platform!r} not in {PLATFORMS}")
        recipe_sha[platform] = hashlib.sha256(Path(path).read_bytes()).hexdigest()
    missing = [p for p in PLATFORMS if p not in recipe_sha]
    if missing:
        parser.error(f"--recipe missing for platforms: {missing}")

    fixture_raw = json.loads(args.fixture_identity.read_bytes())["identity"]
    fixture = odb.BundleIdentity(**fixture_raw)

    mac_ami = {}
    for spec in args.mac_ami:
        arch, _, rest = spec.partition("=")
        image_id, owner, region = rest.split(":")
        mac_ami[arch] = {"image_id": image_id, "owner_account_id": owner, "region": region}

    summary: dict[str, dict[str, str]] = {}
    for platform in PLATFORMS:
        osname, arch = platform.split("/")
        if osname == "linux":
            leg = args.linux_evidence / arch
            identities = json.loads((leg / "identities.json").read_bytes())
            trees = _named_trees(identities["toolchain_trees"])
            ami = json.loads((leg / "ami.json").read_bytes())
            image = odb.ImageIdentity(
                kind="aws-ami",
                image_id=ami["ami_id"],
                owner_account_id=ami["owner"],
                region=ami["region"],
                recipe_sha256=recipe_sha[platform],
            )
            wheelhouse = _wheelhouse_bundle_identity(
                (leg / "wheelhouse" / "tree").resolve(),
                leg / "wheelhouse.deterministic.tar",
                epoch=args.source_date_epoch,
            )
        else:
            identities = json.loads((args.darwin_root / "identities.json").read_bytes())
            plat = identities["platforms"][platform]
            trees = _named_trees(plat["toolchain_trees"])
            pin = mac_ami[arch]
            image = odb.ImageIdentity(
                kind="aws-ami",
                image_id=pin["image_id"],
                owner_account_id=pin["owner_account_id"],
                region=pin["region"],
                recipe_sha256=recipe_sha[platform],
            )
            wheelhouse = _wheelhouse_bundle_identity(
                (args.darwin_root / f"wheelhouse-{arch}" / "tree").resolve(),
                args.darwin_root / f"wheelhouse-{arch}.deterministic.tar",
                epoch=args.source_date_epoch,
            )
        dependency_bundles = _dependency_identities(checkout, platform)
        for replica in REPLICAS:
            attestation = odb.RunnerAttestation(
                builder_id=_builder_id(platform, replica),
                replica=replica,
                allowed_targets=_ALLOWED_TARGETS[platform],
                platform=odb.PlatformIdentity(token=platform),
                image=image,
                egress_policy_sha256=egress_sha,
                toolchain_trees=trees,
                wheelhouse=wheelhouse,
                fixture_bundle=fixture,
                dependency_bundles=dependency_bundles,
            )
            payload = odb.canonical_json_bytes(attestation.as_dict())
            name = f"runner-attestation-{platform.replace('/', '-')}-{replica}.json"
            (out / name).write_bytes(payload)
            # round-trip through the strict loader — the runner-side parser
            loaded = odb.load_runner_attestation(out / name)
            runner_image_id = odb.compute_runner_image_id(loaded)
            summary[f"{platform}#{replica}"] = {
                "file": name,
                "builder_id": attestation.builder_id,
                "runner_image_id": runner_image_id,
                "image_id": image.image_id,
                "recipe_sha256": image.recipe_sha256,
            }

    (out / "attestation-summary.json").write_bytes(odb.canonical_json_bytes({
        "record": "PHASE3_RUNNER_ATTESTATION_SUMMARY",
        "schema_version": 1,
        "egress_policy_sha256": egress_sha,
        "source_date_epoch": args.source_date_epoch,
        "attestations": summary,
    }))
    print(json.dumps(summary, indent=1, sort_keys=True))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
