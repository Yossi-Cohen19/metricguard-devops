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
import contextlib
import hashlib
import json
import os
import re
import shutil
import sys
import tempfile
from collections.abc import Iterator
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

# ─────────────────────────────────────────────────────────────────────
# R3 Step 3 — generated "code-emitted YAML id" index member
# ─────────────────────────────────────────────────────────────────────
#
# metricguard/scanners/yaml_scanner.py emits some MG-YAML-* rule ids
# directly from Python (constant string literals used to build ``Finding``
# rows), not via a dispatched Semgrep rule. metricguard/cli.py's
# ``_load_yaml_rule_id_registry`` (the ``rules explain`` id validator)
# normally recovers those ids by regex-scanning that module's SOURCE TEXT —
# but a compiled (Cython) artifact ships no ``.py`` source, so every
# code-emitted MG-YAML id silently vanishes from ``rules explain`` in a
# protected/compiled build. Compiled artifacts always run in protected-
# rulepack mode, so the fix lives here: the pack itself carries a generated
# index member the registry can read like any other ``*.yml`` file.
#
# The generated member is NOT a Semgrep rule pack: it carries no top-level
# ``rules:`` key, so it is invisible to semgrep dispatch
# (metricguard/scanners/semgrep_scanner.py ``_EXT_TO_RULE`` /
# ``_EXT_EXTRA_RULES`` reference explicit pack filenames only — this file is
# never one of them) and to the severity/pricing metadata readers
# (metricguard/cli.py ``_rule_pack_default_severities`` and
# metricguard/engines/impact_calculator.py ``_load_rule_id_to_metadata`` both
# require a ``"rules"`` key present in the parsed YAML and silently skip
# files without one). Its sole consumer is
# ``cli._load_yaml_rule_id_registry``, which globs every ``*.yml`` under the
# active rules dir and regex-matches ``- id: MG-...`` lines regardless of the
# enclosing top-level key.

_CODE_EMITTED_MEMBER_NAME = "code_emitted_ids.yml"

# The real repo checkout's yaml_scanner.py — the default source the index is
# derived from. Tests building from throwaway ``tmp_path`` rule trees pass an
# explicit ``code_emitted_source`` (or ``None`` to skip generation entirely).
_DEFAULT_CODE_EMITTED_SOURCE = (
    _REPO_ROOT / "metricguard" / "scanners" / "yaml_scanner.py"
)

# Mirrors metricguard/cli.py ``_load_yaml_rule_id_registry``'s exact
# code-emitted-id extraction regex (cli.py's ``_id_re``-adjacent findall
# call), so this generated index always matches what the compiled-artifact
# reader would have recovered from source: quoted ``MG-YAML-<SUFFIX>`` or
# ``MG-YAML-REGEX-FALLBACK`` string literals.
_CODE_EMITTED_ID_RE = re.compile(r"""['"](MG-YAML-(?:[A-Z0-9-]+|REGEX-FALLBACK))['"]""")

_CODE_EMITTED_HEADER = """\
# GENERATED FILE — do not hand-edit (R3 Step 3, code-emitted YAML id index).
#
# This is an index, not a Semgrep rule pack: it carries no top-level
# `rules:` key, so it is invisible to semgrep dispatch and to the
# severity/pricing metadata readers, and is read only by
# metricguard/cli.py `_load_yaml_rule_id_registry` (the `rules explain` id
# validator) so code-emitted MG-YAML-* ids stay resolvable in compiled
# (source-free) artifacts. See the comment above
# scripts/factory/rulepack/build_rulepack.py's
# `_CODE_EMITTED_MEMBER_NAME` for the full rationale.
#
# Regenerated at pack-build time from metricguard/scanners/yaml_scanner.py by
# matching the same quoted MG-YAML-* string-literal pattern
# `_load_yaml_rule_id_registry` uses. Deterministic: ids are deduplicated and
# sorted, so a twice-build of the same yaml_scanner.py produces a
# byte-identical member.
ids:
"""


def generate_code_emitted_ids_yaml(source: Path) -> str:
    """Deterministic ``code_emitted_ids.yml`` text derived from *source*
    (``metricguard/scanners/yaml_scanner.py``).

    Sorted + deduplicated ids, fixed header text, no timestamps — so two
    builds from the same *source* produce byte-identical text.
    """
    text = Path(source).read_text(encoding="utf-8")
    ids = sorted(set(_CODE_EMITTED_ID_RE.findall(text)))
    body = "".join(f"  - id: {rule_id}\n" for rule_id in ids)
    return _CODE_EMITTED_HEADER + body


@contextlib.contextmanager
def _prepared_rules_dir(
    rules_dir: Path, *, code_emitted_source: Path | None
) -> Iterator[Path]:
    """Copy *rules_dir*'s rule YAML files into a fresh temp dir, adding the
    generated ``code_emitted_ids.yml`` index member when *code_emitted_source*
    resolves to a real file. Never mutates *rules_dir* itself — callers
    (including tests building from a real, tracked rules directory) never
    risk writing a generated artifact into a git-tracked tree.
    """
    rules_dir = Path(rules_dir)
    tmp_dir = Path(tempfile.mkdtemp(prefix="mg-rulepack-build-src-"))
    try:
        copied = 0
        for f in sorted(rules_dir.iterdir()):
            if f.is_file() and f.suffix in (".yml", ".yaml"):
                shutil.copy2(f, tmp_dir / f.name)
                copied += 1
        if copied == 0:
            raise ValueError(f"no rule YAML files found under {rules_dir}")
        if code_emitted_source is not None and Path(code_emitted_source).is_file():
            content = generate_code_emitted_ids_yaml(Path(code_emitted_source))
            (tmp_dir / _CODE_EMITTED_MEMBER_NAME).write_text(
                content, encoding="utf-8"
            )
            print(
                f"generated {_CODE_EMITTED_MEMBER_NAME} from {code_emitted_source}"
            )
        else:
            print(
                "skipping code-emitted id index generation: yaml_scanner.py "
                f"source not found at {code_emitted_source}"
            )
        yield tmp_dir
    finally:
        shutil.rmtree(tmp_dir, ignore_errors=True)


def build_rulepack_with_generated_index(
    rules_dir: Path,
    out_path: Path,
    private_key_seed: bytes,
    *,
    code_emitted_source: Path | None = _DEFAULT_CODE_EMITTED_SOURCE,
    **build_kwargs: object,
) -> Path:
    """Build a ``.mgrules`` pack from *rules_dir*, plus the generated R3
    Step-3 ``code_emitted_ids.yml`` index member (see module comment above).

    Thin wrapper over :func:`metricguard.core.rulepack.build_rulepack` — the
    index is generated into a throwaway temp copy of *rules_dir*, never into
    *rules_dir* itself. *code_emitted_source* is the
    ``metricguard/scanners/yaml_scanner.py`` file the index is derived from
    (defaults to the real repo checkout path); pass ``None`` to explicitly
    skip index generation (e.g. building from a throwaway rules tree in a
    test that doesn't need the index).
    """
    with _prepared_rules_dir(
        rules_dir, code_emitted_source=code_emitted_source
    ) as prepared_dir:
        return build_rulepack(prepared_dir, out_path, private_key_seed, **build_kwargs)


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
    code_emitted_source = (
        Path(args.code_emitted_source)
        if args.code_emitted_source
        else _DEFAULT_CODE_EMITTED_SOURCE
    )
    out = build_rulepack_with_generated_index(
        Path(args.rules_dir),
        Path(args.out),
        seed,
        code_emitted_source=code_emitted_source,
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

    # R2a Step 4 — "Factory inputs name the expected pack digest, protection
    # profile, production trust-root digest/key ID, and fail if any different
    # pack is present." scripts/factory/leak_scan.py::load_expected_pack is the
    # consumer and deliberately pins no digest of its own ("regenerated by the
    # pack build itself"); until now nothing produced the descriptor, so the
    # strictest leak-scan mode had no pack identity to check against and an
    # arbitrary signed pack would only ever be reported as `unverified_pack`.
    descriptor_path = out.with_name(out.name + ".expected_pack.json")
    descriptor = {
        "sha256": hashlib.sha256(out.read_bytes()).hexdigest(),
        "key_id": signer_key_id_for_pubkey(pub),
        "protection_profile": args.protection_profile,
        # Context for the F5a/R2b staging gate. Not read by load_expected_pack,
        # which requires exactly the three keys above.
        "pack_filename": out.name,
        "rulepack_version": args.rulepack_version,
        "engine_build_id": args.engine_build_id,
        "trust_root_digest": trust_root_digest_for_pubkey(pub),
    }
    descriptor_path.write_text(
        json.dumps(descriptor, indent=2, sort_keys=True) + "\n", encoding="utf-8"
    )
    print(f"expected-pack descriptor: {descriptor_path} (SHIPS NOWHERE; "
          "feeds leak_scan --expected-pack)")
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
    build.add_argument(
        "--code-emitted-source",
        default=None,
        help=(
            "path to metricguard/scanners/yaml_scanner.py used to derive the "
            "generated code_emitted_ids.yml rules-explain index member "
            "(R3 Step 3; default: the real repo checkout path — override "
            "only for non-standard checkouts)"
        ),
    )
    build.set_defaults(func=_cmd_build)
    return parser


def main(argv: list[str] | None = None) -> int:
    args = build_parser().parse_args(argv)
    return args.func(args)


if __name__ == "__main__":
    raise SystemExit(main())
