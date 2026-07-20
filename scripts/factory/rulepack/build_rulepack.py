#!/usr/bin/env python3
"""Protected local rulepack builder CLI (factory / build tooling only).

Builds and signs ``metricguard-rulepack-<version>.mgrules`` from a locked
rules directory (default: ``metricguard/rules``). The heavy lifting (canonical
manifest, content-root / dispatch-inventory digests, per-file SHA-256, the
signed archive layout) lives in :mod:`metricguard.core.rulepack`; this file is
the thin ``gen-key`` / ``build`` command-line wrapper.

This script is BUILD TOOLING ONLY and must never ship inside a packaged
artifact (``MANIFEST.in`` prunes ``scripts/``; setuptools includes only
``metricguard*``). It is import-safe: importing it has no side effects.

Key handling: the Ed25519 signing key is a raw 32-byte seed stored as a
64-hex-char file (``--key``). ``gen-key`` writes a fresh ``<prefix>.seed.hex``
(mode 0600) + ``<prefix>.pub.hex`` pair; the public hex is what release
artifacts configure as the pinned trust root.

At-rest blob encryption (DEC-010(i)): every rule blob is AES-256-GCM
encrypted, keyed from a separate raw 32-byte symmetric secret stored as a
64-hex-char file (``--obfuscation-key``). ``gen-obfkey`` writes a fresh key
file (mode 0600); the release pipeline embeds the same raw bytes as the
pinned production obfuscation key (mirrors the Ed25519 trust-root pinning).
This key is a build-time deterrence measure, not a secrecy guarantee against
full binary reverse-engineering — see ``metricguard/core/rulepack.py``'s
module docstring for the honest threat boundary.

``build`` also emits an unsigned ``<out>.internal_record.json`` sidecar next
to the pack, carrying internal provenance (``--round-reference`` and other
build identifiers) that is deliberately kept OUT of the signed,
customer-visible ``MANIFEST.json`` (the manifest wording split). That sidecar
must never ship inside a customer artifact.

Usage::

    python scripts/factory/rulepack/build_rulepack.py gen-key \\
        --out-prefix /secure/rulepack-key
    python scripts/factory/rulepack/build_rulepack.py gen-obfkey \\
        --out /secure/rulepack-obfkey.hex
    python scripts/factory/rulepack/build_rulepack.py build \\
        --rules-dir metricguard/rules \\
        --key /secure/rulepack-key.seed.hex \\
        --obfuscation-key /secure/rulepack-obfkey.hex \\
        --engine-build-id 1.0.0+abc1234 \\
        --rulepack-version 1.0.0 \\
        --out dist/metricguard-rulepack-1.0.0.mgrules
"""

from __future__ import annotations

import argparse
import os
import sys
from pathlib import Path

_REPO_ROOT = Path(__file__).resolve().parents[3]
if str(_REPO_ROOT) not in sys.path:  # allow running as a plain script
    sys.path.insert(0, str(_REPO_ROOT))

from metricguard.core.rulepack import (  # noqa: E402
    DEFAULT_PROTECTION_PROFILE,
    DEFAULT_ROUND_REFERENCE,
    DEFAULT_SEMGREP_COMPAT,
    _internal_record_path,
    build_rulepack,
    generate_obfuscation_key,
    public_raw_from_seed,
    signer_key_id_for_pubkey,
    trust_root_digest_for_pubkey,
)


def _cmd_gen_key(args: argparse.Namespace) -> int:
    from cryptography.hazmat.primitives.asymmetric.ed25519 import Ed25519PrivateKey
    from cryptography.hazmat.primitives.serialization import (
        Encoding,
        NoEncryption,
        PrivateFormat,
        PublicFormat,
    )

    key = Ed25519PrivateKey.generate()
    seed = key.private_bytes(Encoding.Raw, PrivateFormat.Raw, NoEncryption())
    pub = key.public_key().public_bytes(Encoding.Raw, PublicFormat.Raw)

    seed_path = Path(f"{args.out_prefix}.seed.hex")
    pub_path = Path(f"{args.out_prefix}.pub.hex")
    fd = os.open(seed_path, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600)
    with os.fdopen(fd, "w") as fh:
        fh.write(seed.hex() + "\n")
    pub_path.write_text(pub.hex() + "\n")
    print(f"wrote {seed_path} (0600) and {pub_path}")
    print(f"trust_root_pubkey_hex={pub.hex()}")
    print(f"trust_root_digest={trust_root_digest_for_pubkey(pub)}")
    print(f"signer_key_id={signer_key_id_for_pubkey(pub)}")
    return 0


def _cmd_gen_obfkey(args: argparse.Namespace) -> int:
    """Generate the AES-256 at-rest obfuscation key (DEC-010(i))."""
    import hashlib

    key = generate_obfuscation_key()
    out_path = Path(args.out)
    fd = os.open(out_path, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600)
    with os.fdopen(fd, "w") as fh:
        fh.write(key.hex() + "\n")
    # Never print the key itself — only a non-sensitive fingerprint, mirroring
    # gen-key's never-print-the-seed convention.
    print(f"wrote {out_path} (0600)")
    print(f"obfuscation_key_fingerprint={hashlib.sha256(key).hexdigest()[:16]}")
    return 0


def _cmd_build(args: argparse.Namespace) -> int:
    seed = bytes.fromhex(Path(args.key).read_text().strip())
    obfuscation_key = bytes.fromhex(Path(args.obfuscation_key).read_text().strip())
    out = build_rulepack(
        Path(args.rules_dir),
        Path(args.out),
        seed,
        rulepack_version=args.rulepack_version,
        engine_build_id=args.engine_build_id,
        semgrep_compat=args.semgrep_compat,
        round_reference=args.round_reference,
        protection_profile=args.protection_profile,
        created_at=args.created_at,
        support_until=args.support_until,
        obfuscation_key=obfuscation_key,
    )
    pub = public_raw_from_seed(seed)
    print(f"built {out} ({out.stat().st_size} bytes)")
    print(f"internal build record: {_internal_record_path(out)} (NEVER ships)")
    print(f"trust_root_digest={trust_root_digest_for_pubkey(pub)}")
    print(f"signer_key_id={signer_key_id_for_pubkey(pub)}")
    return 0


def build_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(description=__doc__)
    sub = parser.add_subparsers(dest="cmd", required=True)

    gen = sub.add_parser("gen-key", help="generate an Ed25519 rulepack keypair")
    gen.add_argument("--out-prefix", required=True)
    gen.set_defaults(func=_cmd_gen_key)

    gen_obf = sub.add_parser(
        "gen-obfkey", help="generate the AES-256 at-rest obfuscation key"
    )
    gen_obf.add_argument("--out", required=True, help="path to write the hex key to")
    gen_obf.set_defaults(func=_cmd_gen_obfkey)

    build = sub.add_parser("build", help="build + sign + encrypt a .mgrules pack")
    build.add_argument(
        "--rules-dir", default=str(_REPO_ROOT / "metricguard" / "rules")
    )
    build.add_argument("--out", required=True)
    build.add_argument("--key", required=True, help="path to 64-hex-char seed file")
    build.add_argument(
        "--obfuscation-key",
        required=True,
        help="path to 64-hex-char AES-256 at-rest obfuscation key file",
    )
    build.add_argument("--rulepack-version", required=True)
    build.add_argument(
        "--engine-build-id",
        required=True,
        help="enforced engine build identifier (e.g. version+shortsha)",
    )
    build.add_argument("--semgrep-compat", default=DEFAULT_SEMGREP_COMPAT)
    build.add_argument(
        "--round-reference",
        default=DEFAULT_ROUND_REFERENCE,
        help=(
            "internal build-record provenance ONLY — never written into the "
            "signed customer-visible MANIFEST.json (manifest wording split); "
            "lands in the <out>.internal_record.json sidecar"
        ),
    )
    build.add_argument("--protection-profile", default=DEFAULT_PROTECTION_PROFILE)
    build.add_argument("--created-at", default=None)
    build.add_argument("--support-until", default=None)
    build.set_defaults(func=_cmd_build)
    return parser


def main(argv: list[str] | None = None) -> int:
    args = build_parser().parse_args(argv)
    return args.func(args)


if __name__ == "__main__":
    raise SystemExit(main())
