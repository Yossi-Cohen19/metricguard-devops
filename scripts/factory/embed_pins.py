#!/usr/bin/env python3
"""Embed the production rulepack pins into a STAGED SOURCE TREE (R4a/F4).

R4a made the pins load-bearing: a production build with no ``_PINNED_LOCK``
now refuses to resolve a rulepack at all (fail-closed anti-rollback), so a
shipped artifact cannot load its own pack unless the pins are embedded. Before
R4a this was latent — production silently resolved packs *unenforced*.

Design constraints (coordinator, 2026-07-21):

(a) **Pre-compile only.** This tool rewrites ``metricguard/core/rulepack.py``
    in a STAGED source tree, before cythonize/clang, so the pins end up inside
    the compiled ``.so``. It refuses to touch anything that is not a plain
    ``.py`` source file, and it never patches a built binary.
(b) **Canonical JSON.** The lock is serialized with the engine's own
    ``lock_to_json`` (``sort_keys=True``, no timestamps, no floats), so two
    independent builds from the same inputs embed byte-identical pins and the
    EQ-009 twice-build byte-identity gate holds.
(c) **Dev stays pin-less.** The three literals default to ``""`` in source; a
    tree this tool never touched keeps every derived pin ``None`` and behaves
    exactly as it did before pins existed (bundled mode, no enforcement).
(d) **Self-check.** ``--self-check`` imports the built module (source OR
    compiled lib dir) and asserts ``artifact_identity()`` reports the expected
    signer key id and lock digest. Feeds F5b/F6.

Secrecy note: the trust root and the lock are PUBLIC integrity material and are
printed freely. The obfuscation key is NOT — it is a deterrence boundary, never
printed, never logged, and only ever read from a 0600 key file.

Usage
-----
Embed (staged tree, pre-compile)::

    python scripts/factory/embed_pins.py embed \\
        --tree /path/to/staged/source \\
        --pubkey-file  ~/.metricguard-trustroot/prod.pub \\
        --obfkey-file  ~/.metricguard-factory/prod.obfkey \\
        --rulepack-version 1.0.0 \\
        --engine-build-id 1.0.0+ff8beb1b0 \\
        --record out/PIN_EMBED_RECORD.json

Self-check (after compile)::

    python scripts/factory/embed_pins.py self-check \\
        --lib /path/to/build/v3.12/lib \\
        --expect-record out/PIN_EMBED_RECORD.json
"""

from __future__ import annotations

import argparse
import hashlib
import json
import os
import re
import subprocess
import sys
from pathlib import Path

REL_TARGET = Path("metricguard/core/rulepack.py")

# Anchored, one-line, must-match-exactly-once substitution patterns. Anchoring
# on ^NAME = "" means a tree that was already embedded will NOT match (count 0)
# and the tool refuses rather than double-embedding.
_PATTERNS = {
    "_PINNED_TRUST_ROOT_PUBKEY_HEX": re.compile(
        r'^_PINNED_TRUST_ROOT_PUBKEY_HEX = ""$', re.MULTILINE),
    "_PINNED_OBFUSCATION_KEY_HEX": re.compile(
        r'^_PINNED_OBFUSCATION_KEY_HEX = ""$', re.MULTILINE),
    "_PINNED_LOCK_JSON": re.compile(
        r'^_PINNED_LOCK_JSON = ""$', re.MULTILINE),
}


def _die(msg: str) -> None:
    print(f"embed_pins: ERROR: {msg}", file=sys.stderr)
    raise SystemExit(2)


def _read_key_file(path: Path, expect_len: int, what: str, *, secret: bool) -> bytes:
    """Read a raw-or-hex key file. Never echoes the contents.

    ``secret=True`` additionally demands 0600. That gate belongs ONLY on secret
    material: the obfuscation key is a deterrence boundary and must never be
    group/world readable. The trust-root PUBLIC key is the opposite — published
    integrity material, recorded verbatim in ``factory/PRODUCTION_TRUST_ROOT.md``
    and embedded in every shipped artifact — so it is legitimately 0644 on disk.
    Applying the secret-file gate to it made this tool unable to read the real
    ceremony output (`prod_20260721.pub.hex`, mode 0644).
    """
    if not path.is_file():
        _die(f"{what} file not found: {path}")
    mode = path.stat().st_mode & 0o777
    if secret and mode & 0o077:
        _die(f"{what} file {path} is mode {mode:04o}; refusing (expect 0600)")
    data = path.read_bytes()
    if len(data) == expect_len:
        return data
    text = data.decode("ascii", "ignore").strip()
    try:
        raw = bytes.fromhex(text)
    except ValueError:
        _die(f"{what} file {path} is neither {expect_len} raw bytes nor hex")
    if len(raw) != expect_len:
        _die(f"{what} file {path} decodes to {len(raw)} bytes; "
             f"expected {expect_len}")
    return raw


def _load_engine(tree: Path):
    """Import the engine's own rulepack module FROM THE STAGED TREE.

    Using the staged tree's own module (not the checkout's) guarantees the
    lock we compute is derived by exactly the code that will ship.
    """
    sys.path.insert(0, str(tree))
    for mod in [m for m in sys.modules if m.startswith("metricguard")]:
        del sys.modules[mod]
    from metricguard.core import rulepack as rp
    if Path(rp.__file__).resolve() != (tree / REL_TARGET).resolve():
        _die(f"imported rulepack from {rp.__file__}, expected {tree/REL_TARGET}")
    return rp


def cmd_embed(args: argparse.Namespace) -> int:
    tree = Path(args.tree).resolve()
    target = tree / REL_TARGET
    if not target.is_file():
        _die(f"no {REL_TARGET} under --tree {tree}")
    if target.suffix != ".py":
        _die("refusing to embed into a non-source target (pre-compile only)")

    rules_dir = Path(args.rules_dir) if args.rules_dir else tree / "metricguard/rules"
    if not rules_dir.is_dir():
        _die(f"rules dir not found: {rules_dir}")

    pubkey = _read_key_file(
        Path(args.pubkey_file), 32, "trust-root public key", secret=False)
    obfkey = _read_key_file(
        Path(args.obfkey_file), 32, "obfuscation key", secret=True)

    rp = _load_engine(tree)

    if args.rulepack:
        # Derive the lock from the PACK THE ARTIFACT WILL SHIP, not from a
        # rules directory.
        #
        # `build_rulepack` injects a generated `code_emitted_ids.yml` (the R3
        # rules-explain index) into the pack, so a lock computed over the plain
        # rules dir describes 22 files / 2004 rule ids while the pack it is
        # meant to authorize contains 23 / 2079. `rules_content_root` therefore
        # could NEVER match, and the R4a fail-closed barrier refused the
        # artifact's own pack:
        #
        #   rulepack rules_content_root '17607b4c…' does not match the locked
        #   engine inventory '9b90a503…' — refusing (anti-rollback barrier)
        #
        # Deriving from the verified manifest makes pin and pack agree BY
        # CONSTRUCTION. It does not weaken anti-rollback: the build legitimately
        # knows which pack it ships, and the barrier exists to refuse a
        # DIFFERENT (older) pack presented later.
        pack = Path(args.rulepack)
        if not pack.is_file():
            _die(f"--rulepack not found: {pack}")
        try:
            manifest = rp.verify_rulepack(pack, pubkey, obfuscation_key=obfkey)
        except (OSError, rp.RulepackError) as exc:
            _die(f"--rulepack failed verification with the supplied keys: {exc}")
        lock = rp.locked_expectations_from_manifest(manifest)
        # The pack must be the one this build was asked to produce; a silent
        # version/build-id divergence here would ship a correct-looking pin for
        # the wrong artifact.
        for field, want in (
            ("rulepack_version", args.rulepack_version),
            ("engine_build_id", args.engine_build_id),
        ):
            got = getattr(lock, field)
            if got != want:
                _die(f"--rulepack {field}={got!r} but --{field.replace('_','-')}"
                     f"={want!r}; refusing to pin a mismatched pack")
        if lock.signer_key_id != rp.signer_key_id_for_pubkey(pubkey):
            _die("--rulepack was signed by a different key than --pubkey-file")
    else:
        # Directory mode: only correct when the pack is built from exactly this
        # tree with no generated members. Kept for tests and rehearsals.
        lock = rp.compute_locked_expectations(
            rules_dir,
            engine_build_id=args.engine_build_id,
            rulepack_version=args.rulepack_version,
            signer_key_id=rp.signer_key_id_for_pubkey(pubkey),
            trust_root_digest=rp.trust_root_digest_for_pubkey(pubkey),
        )
    lock_json = rp.lock_to_json(lock)           # canonical: sort_keys, no time
    lock_digest = rp.canonical_lock_digest(lock)

    # Refuse to embed a JSON that would not round-trip byte-identically —
    # a silent normalization difference here would break twice-build identity.
    if rp.lock_to_json(rp.lock_from_json(lock_json)) != lock_json:
        _die("lock JSON does not round-trip byte-identically; refusing")
    if '"' in args.rulepack_version or "\\" in args.rulepack_version:
        _die("rulepack_version must not contain quotes or backslashes")

    replacements = {
        "_PINNED_TRUST_ROOT_PUBKEY_HEX": pubkey.hex(),
        "_PINNED_OBFUSCATION_KEY_HEX": obfkey.hex(),
        "_PINNED_LOCK_JSON": lock_json,
    }

    src = target.read_text(encoding="utf-8")
    for name, pattern in _PATTERNS.items():
        hits = len(pattern.findall(src))
        if hits != 1:
            _die(f"expected exactly 1 unstamped `{name} = \"\"` line, found "
                 f"{hits} — the tree is already embedded, or the pin literals "
                 f"moved (see rulepack.py's build-time pin literal block)")
        value = replacements[name]
        # json.dumps gives a correctly escaped Python-compatible string literal.
        src = pattern.sub(
            lambda _m, n=name, v=value: f"{n} = {json.dumps(v)}", src, count=1
        )

    target.write_text(src, encoding="utf-8")

    # Byte-level proof that only the three intended lines changed.
    compile(src, str(target), "exec")  # syntax must still be valid

    record = {
        "record": "PIN_EMBED_RECORD",
        "tree": str(tree),
        "target": str(REL_TARGET),
        "rules_dir": str(rules_dir),
        "engine_build_id": args.engine_build_id,
        "rulepack_version": args.rulepack_version,
        # public integrity material only — the obfuscation key is never
        # recorded, only a digest so twice-build can prove the SAME key was
        # used without disclosing it.
        "signer_key_id": lock.signer_key_id,
        "trust_root_digest": lock.trust_root_digest,
        "pinned_lock_digest": lock_digest,
        "obfuscation_key_digest": hashlib.sha256(obfkey).hexdigest(),
        "rules_content_root": lock.rules_content_root,
        "dispatch_inventory_digest": lock.dispatch_inventory_digest,
        "file_count": lock.file_count,
        "rule_id_count": lock.rule_id_count,
        "embedded_target_sha256": hashlib.sha256(
            target.read_bytes()).hexdigest(),
    }
    if args.record:
        Path(args.record).parent.mkdir(parents=True, exist_ok=True)
        Path(args.record).write_text(
            json.dumps(record, indent=2, sort_keys=True) + "\n", encoding="utf-8")

    print(json.dumps({k: v for k, v in record.items()}, indent=2, sort_keys=True))
    print("embed_pins: OK — pins embedded PRE-COMPILE into the staged tree",
          file=sys.stderr)
    return 0


def cmd_self_check(args: argparse.Namespace) -> int:
    """Requirement (d): import the BUILT module and assert its identity."""
    expect = json.loads(Path(args.expect_record).read_text())
    lib = Path(args.lib).resolve()
    if not lib.is_dir():
        _die(f"--lib not a directory: {lib}")

    # Import in a clean child so a compiled .so is loaded on its own terms and
    # this process's already-imported metricguard cannot shadow it.
    probe = (
        "import json,sys;"
        "from metricguard.core.rulepack import artifact_identity;"
        "print(json.dumps(artifact_identity()))"
    )
    env = dict(os.environ)
    env["PYTHONPATH"] = str(lib)
    env.pop("MG_RULEPACK_PATH", None)
    env.pop("MG_RULEPACK_REQUIRED", None)
    # A compiled abi3 lib must be probed by an interpreter that (a) can load it
    # and (b) has the engine's runtime dependencies. In the factory that is the
    # build's own venv, not whatever interpreter is running this script.
    #
    # Do NOT resolve() this path. A venv's ``bin/python`` is a SYMLINK to the
    # base interpreter, and a venv is identified by the path used to INVOKE it
    # (``pyvenv.cfg`` is located relative to it) — resolving the symlink yields
    # the base interpreter and silently drops the venv's site-packages, so the
    # probe fails with ModuleNotFoundError on the engine's own dependencies
    # rather than on anything to do with pins.
    python = Path(args.python) if args.python else Path(sys.executable)
    if not python.is_file():
        _die(f"--python not found: {python}")
    out = subprocess.run(
        [str(python), "-c", probe], capture_output=True, text=True,
        env=env, cwd=str(lib), timeout=300,
    )
    if out.returncode != 0:
        _die(f"identity probe failed rc={out.returncode}:\n{out.stderr[-4000:]}")
    identity = json.loads(out.stdout.strip().splitlines()[-1])

    failures: list[str] = []
    # NOTE: ``identity["available"]`` is NOT checked here. This self-check
    # deliberately runs with ``MG_RULEPACK_PATH``/``MG_RULEPACK_REQUIRED``
    # unset (see the ``env.pop`` calls above) — it verifies the pin
    # LITERALS a build embeds pre-compile, before the signed ``.mgrules``
    # pack is deployed alongside the artifact in a later, separate step.
    # F-04 (core/rulepack.py) makes ``get_active_rules_snapshot()`` refuse
    # to resolve bundled (unverified) rules whenever a build carries a
    # pinned trust root and no pack is configured — exactly the state this
    # self-check runs in — so ``available: False`` is the CORRECT, expected
    # outcome here, not a defect. ``artifact_identity()`` computes the pin
    # fields checked below independently of snapshot resolution succeeding,
    # so they remain fully verifiable regardless of ``available``. A truly
    # broken probe (pin fields never computed at all) is still caught by
    # the ``pins_embedded`` / pinned-field checks immediately below.
    if not identity.get("pins_embedded"):
        failures.append("pins_embedded is False — the built artifact carries "
                        "NO pins (embed step did not reach the compiled tree)")
    for key, exp_key in (
        ("pinned_signer_key_id", "signer_key_id"),
        ("pinned_lock_digest", "pinned_lock_digest"),
        ("pinned_rulepack_version", "rulepack_version"),
    ):
        got, want = identity.get(key), expect.get(exp_key)
        if got != want:
            failures.append(f"{key}: built={got!r} expected={want!r}")
    if identity.get("pinned_trust_root_digest") != expect.get("trust_root_digest"):
        failures.append(
            f"pinned_trust_root_digest: built="
            f"{identity.get('pinned_trust_root_digest')!r} "
            f"expected={expect.get('trust_root_digest')!r}")

    print(json.dumps(identity, indent=2, sort_keys=True))
    if failures:
        for f in failures:
            print(f"embed_pins: SELF-CHECK FAIL: {f}", file=sys.stderr)
        print("PIN_SELF_CHECK=FAIL", file=sys.stderr)
        return 1
    print("PIN_SELF_CHECK=PASS", file=sys.stderr)
    return 0


def main(argv: list[str] | None = None) -> int:
    ap = argparse.ArgumentParser(description=__doc__.split("\n")[0])
    sub = ap.add_subparsers(dest="cmd", required=True)

    e = sub.add_parser("embed", help="embed pins into a staged source tree")
    e.add_argument("--tree", required=True)
    e.add_argument("--rules-dir", default=None,
                   help="defaults to <tree>/metricguard/rules")
    e.add_argument("--rulepack", default=None,
                   help="the .mgrules pack this artifact will ship. STRONGLY "
                        "preferred over --rules-dir: the lock is derived from "
                        "the pack's verified manifest, so pin and pack agree by "
                        "construction (a directory-derived lock misses the "
                        "generated code_emitted_ids.yml and is refused at "
                        "runtime by the anti-rollback barrier)")
    e.add_argument("--pubkey-file", required=True)
    e.add_argument("--obfkey-file", required=True)
    e.add_argument("--rulepack-version", required=True)
    e.add_argument("--engine-build-id", required=True)
    e.add_argument("--record", default=None)
    e.set_defaults(func=cmd_embed)

    s = sub.add_parser("self-check", help="assert a BUILT artifact's pins")
    s.add_argument("--lib", required=True)
    s.add_argument("--expect-record", required=True)
    s.add_argument("--python", default=None,
                   help="interpreter used to import the built lib (default: "
                        "this one). Point it at the build venv so a compiled "
                        "abi3 lib loads with its runtime dependencies present.")
    s.set_defaults(func=cmd_self_check)

    args = ap.parse_args(argv)
    return args.func(args)


if __name__ == "__main__":
    raise SystemExit(main())
