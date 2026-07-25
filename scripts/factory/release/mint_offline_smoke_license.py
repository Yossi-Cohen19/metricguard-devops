#!/usr/bin/env python3
"""Mint the counted-build smoke ``customer.mglicense`` (offline Enterprise).

The candidate workflow's runtime smoke installs ``customer.mglicense`` inside
every built artifact via ``metricguard license install``; the install path
(:func:`metricguard.core.license._validate_offline_license_payload`) requires a
production-signed offline-Enterprise JWT whose ``artifact_binding`` matches the
EXACT RC identity (engine commit/version, artifact-input-lock sha, and the
frozen rulepack's full identity incl. its canonical lock digest) plus an
embedded complete cursor-zero ``revocation_snapshot``.

Everything is derived from the frozen inputs — nothing is typed in by hand:
the rulepack identity comes from ``verify_rulepack`` on the frozen pack (the
same fail-closed reader the engine ships), the engine identity comes from the
verified ``ARTIFACT_INPUT_LOCK``, and the signer must derive to the compiled
offline trust root kid. Self-check re-validates the minted bundle through the
engine's own verifier with only the runtime-binding lookup patched (the real
binding equality is exactly what the counted smoke gate proves).

Custody: the signing-key file is read in place and never echoed; the output is
written 0600. Run under Yossi's authorization (production license key).
"""

from __future__ import annotations

import argparse
import base64
import hashlib
import json
import sys
import time
import uuid
from pathlib import Path

REPO_ROOT = Path(__file__).resolve().parents[3]
sys.path.insert(0, str(REPO_ROOT))

from cryptography.hazmat.primitives import serialization

from metricguard.core import license as lic
from metricguard.core import rulepack


def _b64url(data: bytes) -> str:
    return base64.urlsafe_b64encode(data).rstrip(b"=").decode("ascii")


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--signing-key-json", type=Path, required=True,
                        help='custody JSON file with {"private_key_pem": ...}')
    parser.add_argument("--expected-kid", default="62e3accbd32fd63c")
    parser.add_argument("--lock", type=Path, required=True,
                        help="ARTIFACT_INPUT_LOCK.json")
    parser.add_argument("--expected-lock-file-sha256", required=True)
    parser.add_argument("--rulepack", type=Path, required=True)
    parser.add_argument("--rulepack-public-key-hex-file", type=Path, required=True,
                        help="custody hex file of the rulepack trust-root public key")
    parser.add_argument("--obfuscation-key-file", type=Path, required=True,
                        help="custody hex file of the production obfuscation key")
    parser.add_argument("--org-id", default="org_internal_phase3_smoke")
    parser.add_argument("--license-id", default="lic_phase3_counted_smoke")
    parser.add_argument("--days", type=int, default=30)
    parser.add_argument("--output", type=Path, required=True)
    args = parser.parse_args()

    signing = json.loads(args.signing_key_json.read_text())
    key = serialization.load_pem_private_key(
        signing["private_key_pem"].encode(), password=None
    )
    public_raw = key.public_key().public_bytes(
        serialization.Encoding.Raw, serialization.PublicFormat.Raw
    )
    kid = hashlib.sha256(public_raw).hexdigest()[:16]
    if kid != args.expected_kid:
        raise SystemExit(f"signing key derives kid {kid}, expected {args.expected_kid}")

    lock_bytes = args.lock.read_bytes()
    lock_file_sha256 = hashlib.sha256(lock_bytes).hexdigest()
    if lock_file_sha256 != args.expected_lock_file_sha256:
        raise SystemExit("ARTIFACT_INPUT_LOCK sha mismatch")
    lock = json.loads(lock_bytes)
    engine_commit = lock["artifact_source_commit"]
    engine_version = lock["artifact_version"]

    trust_root_raw = bytes.fromhex(
        args.rulepack_public_key_hex_file.read_text().strip()
    )
    obf_key = bytes.fromhex(args.obfuscation_key_file.read_text().strip())
    manifest = rulepack.verify_rulepack(
        args.rulepack, trust_root_raw, None, obfuscation_key=obf_key
    )
    pack_lock = rulepack.locked_expectations_from_manifest(manifest)
    if pack_lock.engine_build_id != f"{engine_version}+{engine_commit[:9]}":
        raise SystemExit(
            f"rulepack engine_build_id {pack_lock.engine_build_id!r} does not "
            f"match the lock's engine identity"
        )
    rulepack_identity = {
        field: getattr(pack_lock, field)
        for field in lic._RULEPACK_LICENSE_IDENTITY_FIELDS
    }
    rulepack_identity["lock_sha256"] = rulepack.canonical_lock_digest(pack_lock)

    binding = {
        "artifact_family_id": f"mgaf-v1:{lock_file_sha256}",
        "artifact_input_lock_sha256": lock_file_sha256,
        "engine_commit": engine_commit,
        "engine_version": engine_version,
        "rulepack_identity": rulepack_identity,
        "schema_version": 1,
    }

    now = int(time.time())
    expires_at = now + args.days * 86400
    snapshot = {
        "type": "revocation_snapshot",
        "schema_version": lic._OFFLINE_REVOCATION_SNAPSHOT_SCHEMA_VERSION,
        "iss": lic._OFFLINE_LICENSE_ISSUER,
        "aud": lic.OFFLINE_REVOCATION_SNAPSHOT_AUDIENCE,
        "iat": now,
        "exp": expires_at,
        "signer_key_id": kid,
        "from_cursor": 0,
        "generation": 0,
        "cursor": 0,
        "complete": True,
        "entry_count": 0,
        "revoked_jtis": [],
    }
    snapshot["content_sha256"] = lic._revocation_snapshot_content_sha256(
        from_cursor=0, generation=0, cursor=0, complete=True, entries=[]
    )
    payload = {
        "type": "license",
        "artifact_type": lic.OFFLINE_LICENSE_ARTIFACT_TYPE,
        "schema_version": lic.OFFLINE_LICENSE_SCHEMA_VERSION,
        "iss": lic._OFFLINE_LICENSE_ISSUER,
        "aud": lic.OFFLINE_LICENSE_AUDIENCE,
        "sub": args.org_id,
        "org_id": args.org_id,
        "license_id": args.license_id,
        "license_generation": 1,
        "tier": "enterprise",
        "iat": now,
        "issued_at": now,
        "nbf": now - 1,
        "not_before": now - 1,
        "exp": expires_at,
        "expires_at": expires_at,
        "support_until": expires_at + 86400,
        "entitlements": {"offline": True, "scan": True},
        "jti": str(uuid.uuid4()),
        "signer_key_id": kid,
        "artifact_binding": binding,
        "revocation_snapshot": snapshot,
    }

    header = {"alg": "EdDSA", "typ": "JWT", "kid": kid}
    signing_input = (
        _b64url(json.dumps(header, separators=(",", ":"), sort_keys=True).encode())
        + "."
        + _b64url(json.dumps(payload, separators=(",", ":"), sort_keys=True).encode())
    )
    signature = key.sign(signing_input.encode("ascii"))
    token = signing_input + "." + _b64url(signature)

    # Self-check through the engine's own verifier: signature + full offline
    # payload validation, with only the runtime binding lookup patched (a dev
    # checkout is not a production build; the counted smoke proves the real
    # binding equality inside the built artifact).
    verified = lic._decode_verified_license_jwt(token, source="mint-self-check")
    if verified is None:
        raise SystemExit("self-check: minted JWT failed signature validation")
    original = lic._runtime_offline_artifact_binding
    lic._runtime_offline_artifact_binding = lambda: json.loads(json.dumps(binding))
    try:
        ok, msg = lic._validate_offline_license_payload(verified)
    finally:
        lic._runtime_offline_artifact_binding = original
    if not ok:
        raise SystemExit(f"self-check: minted payload rejected: {msg}")

    args.output.touch(mode=0o600, exist_ok=False)
    args.output.write_text(token + "\n")
    print(
        json.dumps(
            {
                "record": "PHASE3_SMOKE_MGLICENSE_MINT",
                "kid": kid,
                "org_id": args.org_id,
                "license_id": payload["license_id"],
                "jti": payload["jti"],
                "iat": now,
                "exp": expires_at,
                "engine_commit": engine_commit,
                "engine_version": engine_version,
                "artifact_input_lock_sha256": lock_file_sha256,
                "rulepack_lock_sha256": rulepack_identity["lock_sha256"],
                "output_sha256": hashlib.sha256((token + "\n").encode()).hexdigest(),
            },
            indent=1,
            sort_keys=True,
        )
    )
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
