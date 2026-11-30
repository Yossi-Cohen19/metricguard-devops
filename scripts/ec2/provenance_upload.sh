#!/bin/bash
# Shared provenance-first upload helpers for EC2 scan user data.

# MUST run AFTER the SSA build bootstrap. The bootstrap initializes Git
# submodules that Go local-replace directives require, which can add tens of
# thousands of foreign source files to the scan tree. Snapshotting the manifest
# first made those sources unrecordable by construction: `repository_commit`
# describes only the parent, and a submodule sitting at its pinned gitlink
# leaves `git status --porcelain` clean, so `repository_dirty:false` stayed
# truthful while the tree held source the recorded commit does not contain.
# The optional 5th argument is the bootstrap's submodule record; each entry it
# names is embedded under the owning repository as `submodules`.
mg_create_source_manifest() {
  local shas_path="$1"
  local output_path="$2"
  local repos_dir="$3"
  local manifest_id="$4"
  local submodule_record="${5:-}"
  local require_canonical_source="${6:-0}"
  local expected_repositories="${7:-0}"
  local python_bin="${MG_PROVENANCE_PYTHON:-${VIRTUAL_ENV:+$VIRTUAL_ENV/bin/python}}"
  python_bin="${python_bin:-python3}"
  "$python_bin" - "$shas_path" "$output_path" "$repos_dir" "$manifest_id" "$submodule_record" "$require_canonical_source" "$expected_repositories" "${@:8}" <<'PY'
import json
import re
import subprocess
import sys
from pathlib import Path

from metricguard.core.provenance import source_line_ending_receipt

shas_path, output_path, repos_dir, manifest_id, submodule_record, require_canonical, expected, *eligible = sys.argv[1:]
if require_canonical not in {"0", "1"}:
    raise SystemExit("invalid canonical source preflight mode")
with open(shas_path, encoding="utf-8") as handle:
    repo_shas = json.load(handle)
if not isinstance(repo_shas, dict):
    raise SystemExit("repository SHA map must be an object")
evidence_errors = []
if require_canonical == "1" and (
    not expected.isdecimal() or int(expected) <= 0 or len(repo_shas) != int(expected)
):
    evidence_errors.append("repository count does not match expected shard membership")
if eligible and (
    len(set(eligible)) != len(eligible)
    or set(repo_shas) != set(eligible)
    or {path.name for path in Path(repos_dir).iterdir() if path.is_dir()} != set(eligible)
):
    evidence_errors.append("repository names do not match verified shard membership")

# submodules_by_repo stays {} when no record path was passed; it becomes a
# populated mapping (possibly empty per repo) once the bootstrap has run.
submodules_by_repo: dict[str, list] = {}
record_status = "not_supplied"
if submodule_record:
    record_status = "unreadable"
    try:
        with open(submodule_record, encoding="utf-8") as handle:
            parsed = json.load(handle)
    except (OSError, json.JSONDecodeError) as exc:
        print(f"WARN: cannot read submodule record {submodule_record}: {exc}", file=sys.stderr)
    else:
        rows = parsed.get("submodules") if isinstance(parsed, dict) else None
        if isinstance(rows, list) and parsed.get("schema_version") == "metricguard.go_local_replace_submodules.v1":
            record_status = "recorded"
            for row in rows:
                if (
                    not isinstance(row, dict)
                    or not isinstance(row.get("repo"), str)
                    or row.get("repo") not in repo_shas
                    or not isinstance(row.get("submodule_path"), str)
                    or not row["submodule_path"]
                    or row["submodule_path"] in {".", ".."}
                    or Path(row["submodule_path"]).is_absolute()
                    or ".." in Path(row["submodule_path"]).parts
                    or not isinstance(row.get("url"), str) or not row["url"]
                    or not isinstance(row.get("commit"), str)
                    or re.fullmatch(r"[0-9a-fA-F]{40}", row["commit"]) is None
                ):
                    record_status = "malformed"
                    continue
                if require_canonical == "1":
                    submodule_head = subprocess.run(
                        ["git", "-C", str(Path(repos_dir) / row["repo"] / row["submodule_path"]),
                         "rev-parse", "HEAD"],
                        check=False, capture_output=True, text=True,
                    )
                    if submodule_head.returncode or submodule_head.stdout.strip().lower() != row["commit"].lower():
                        record_status = "malformed"
                        continue
                submodules_by_repo.setdefault(str(row.get("repo", "")), []).append(
                    {
                        "path": row.get("submodule_path"),
                        "url": row.get("url"),
                        "commit": row.get("commit"),
                    }
                )
if require_canonical == "1" and record_status != "recorded":
    evidence_errors.append("submodule record is absent, unreadable or malformed")

entries = {}
unpublishable = []
for name, commit in sorted(repo_shas.items()):
    if not isinstance(name, str) or not name or Path(name).name != name or name in {".", ".."}:
        raise SystemExit("invalid repository name in SHA map")
    repo_path = Path(repos_dir) / name
    head = subprocess.run(
        ["git", "-C", str(repo_path), "rev-parse", "HEAD"],
        check=False, capture_output=True, text=True,
    )
    valid_commit = isinstance(commit, str) and re.fullmatch(r"[0-9a-fA-F]{40}", commit) is not None
    if (
        not valid_commit
        or head.returncode != 0 or head.stdout.strip().lower() != commit.lower()
    ):
        evidence_errors.append(f"repository HEAD does not match full commit: {name}")
    status = subprocess.run(
        ["git", "-C", str(repo_path), "status", "--porcelain", "--untracked-files=all"],
        check=False,
        capture_output=True,
        text=True,
    )
    dirty = None if status.returncode else bool(status.stdout)
    normalization = (
        source_line_ending_receipt(repo_path, commit)
        if dirty is True and valid_commit else None
    )
    if dirty is not False and normalization is None:
        unpublishable.append(name)
        print("SOURCE_PROVENANCE_UNPUBLISHABLE " + json.dumps({
            "repository": name,
            "git_status_returncode": status.returncode,
            "status_paths": status.stdout.splitlines()[:100],
            "status_paths_truncated": len(status.stdout.splitlines()) > 100,
        }, sort_keys=True), file=sys.stderr)
    entries[name] = {
        "repository_commit": commit,
        "repository_dirty": dirty,
        "line_ending_normalization": normalization,
        "source_archive_status": "not_used",
        "submodules": sorted(
            submodules_by_repo.get(name, []),
            key=lambda row: str(row.get("path") or ""),
        ),
    }
document = {
    "schema_version": "metricguard.source_manifest.v1",
    "manifest_id": manifest_id,
    "submodule_record_status": record_status,
    "entries": entries,
}
with open(output_path, "w", encoding="utf-8") as handle:
    json.dump(document, handle, indent=2, sort_keys=True)
    handle.write("\n")
if require_canonical == "1" and (unpublishable or evidence_errors):
    raise SystemExit("canonical source preflight failed: " + "; ".join(unpublishable + evidence_errors))
PY
}

mg_write_shard_provenance() {
  local artifact_status="$1"
  local completion_status="$2"
  local output="${3:-/tmp/shard_provenance.json}"
  local partition="${4:-}"
  local manifest_snapshot="${5:-}"
  local prepared_digest="${6:-}"
  local ssa_build_sha256="" ssa_build_hash_output
  local engine_revision="${HEAD_SHA:-${MG_ENGINE_COMMIT:-}}"

  if [ -f /tmp/ssa_build_provenance.json ]; then
    ssa_build_hash_output=$(sha256sum /tmp/ssa_build_provenance.json) || return 1
    ssa_build_sha256="${ssa_build_hash_output%% *}"
    if ! [[ "$ssa_build_sha256" =~ ^[0123456789abcdef]{64}$ ]] ||
        [ "$ssa_build_hash_output" != "$ssa_build_sha256  /tmp/ssa_build_provenance.json" ]; then
      echo "ERROR: invalid sha256sum output for ssa_build_provenance.json" >&2
      return 1
    fi
  fi
  python3 - "$output" "$artifact_status" "$completion_status" \
    "$engine_revision" "$partition" "$ssa_build_sha256" "/tmp/source_manifest.json" \
    "$manifest_snapshot" "$prepared_digest" <<'PY'
import hashlib
import json
import os
import re
import subprocess
import sys
from contextlib import suppress
from pathlib import Path
from stat import S_ISREG

(
    output,
    artifact_status,
    completion_status,
    engine_revision,
    partition,
    ssa_build_sha256,
    manifest_filename,
    manifest_snapshot,
    prepared_digest,
) = sys.argv[1:]

manifest_path = Path(manifest_filename)
manifest_status, manifest_sha256 = "unverified", None
manifest_is_file = False
try:
    with suppress(FileNotFoundError):
        manifest_is_file = S_ISREG(manifest_path.stat().st_mode)
    if manifest_is_file:
        body = manifest_path.read_bytes()
        if not body:
            raise ValueError("source_manifest.json is empty")
        # Read the hasher's raw output directly. Keep stderr and reject a
        # failing child even if it printed a correctly formed digest.
        result = subprocess.run(["sha256sum", str(manifest_path)], stdout=subprocess.PIPE, check=False)
        if result.returncode:
            raise ValueError(f"sha256sum exited {result.returncode}")
        match = re.fullmatch(rb"([0-9a-f]{64})  " + re.escape(os.fsencode(manifest_path)) + rb"\n", result.stdout)
        if match is None:
            raise ValueError("invalid sha256sum output")
        digest = match[1].decode("ascii")
        if body != manifest_path.read_bytes():
            raise ValueError("manifest changed while hashing")
        if digest != hashlib.sha256(body).hexdigest():
            raise ValueError("digest does not match the manifest bytes")
        if prepared_digest and Path(prepared_digest).read_bytes() != match[1] + b"\n":
            raise ValueError("manifest differs from the one used to prepare the reports")
        if manifest_snapshot:
            Path(manifest_snapshot).write_bytes(body)
        manifest_status, manifest_sha256 = "present", digest
    else:
        manifest_status = "missing"
        if artifact_status == "canonical":
            raise ValueError("required source_manifest.json missing or not a regular file")
except (OSError, ValueError) as exc:
    print(f"Source manifest verification failed: {exc}", file=sys.stderr)
    if artifact_status == "canonical":
        raise SystemExit(3) from exc

document = {
    "schema_version": "metricguard.shard_provenance.v1",
    "engine": {
        "requested_revision": os.environ.get("MG_SCAN_REQUESTED_ENGINE", ""),
        "revision": engine_revision or None,
    },
    "rules": {"content_root": os.environ.get("MG_RULE_REVISION") or None},
    "scan_options": {"source_namespace_memo": os.environ.get("MG_SOURCE_NAMESPACE_MEMO"),
                     "repo_pins_sha256": os.environ.get("MG_REPO_PINS_SHA256")},
    "source_manifest": {
        "status": manifest_status,
        "identity": os.environ.get("MG_SOURCE_MANIFEST_ID") or None,
        "sha256": manifest_sha256,
    },
    "artifact": {
        "status": artifact_status,
        "completion_status": completion_status,
        "shard_id": os.environ.get("MG_SCAN_SHARD_ID", ""),
        "attempt_id": os.environ.get("MG_SCAN_ATTEMPT_ID", ""),
        "round_id": os.environ.get("MG_SCAN_ROUND", ""),
        "shard_map_sha256": os.environ.get("MG_SCAN_SHARD_MAP_SHA256", ""),
    },
    "sidecars": {
        "repo_shas": partition != "held" and os.path.isfile("/tmp/repo_shas.json"),
        "source_manifest": manifest_is_file,
        "activation": os.path.isfile("/tmp/mg_activation_status.json"),
        "ssa_build": bool(ssa_build_sha256),
        **({"ssa_build_sha256": ssa_build_sha256} if ssa_build_sha256 else {}),
        "ssa_health": os.path.isfile("/tmp/ssa_health.txt"),
    },
}
with open(output, "w", encoding="utf-8") as handle:
    json.dump(document, handle, indent=2, sort_keys=True)
    handle.write("\n")
PY
}

mg_upload_required_sidecar() {
  local source="$1"
  local destination="$2"
  local attempt
  [ -s "$source" ] || {
    echo "ERROR: required provenance sidecar missing or empty: ${source}" >&2
    return 1
  }
  for attempt in 1 2 3; do
    echo "PROVENANCE_UPLOAD required attempt=${attempt} source=${source} destination=${destination}"
    aws s3 cp "$source" "$destination" --region "$REGION" && return 0
    sleep "$attempt"
  done
  return 1
}

mg_upload_optional_sidecar() {
  local source="$1"
  local destination="$2"
  local attempt
  [ -f "$source" ] || return 0
  for attempt in 1 2 3; do
    echo "PROVENANCE_UPLOAD present attempt=${attempt} source=${source} destination=${destination}"
    aws s3 cp "$source" "$destination" --region "$REGION" && return 0
    sleep "$attempt"
  done
  return 1
}

# Return 3 for source-sidecar failures, so terminal evidence can name the
# refused publication stage while preserving diagnostic reports.
mg_publish_provenance_sidecars() (
  local destination_prefix="$1"
  local artifact_status="$2"
  local completion_status="$3"
  local ssa_build_destination="${4:-${destination_prefix}/ssa_build_provenance.json}"
  local partition="${5:-}"
  local prepared_digest="${6:-}"
  local snapshot_dir snapshot=""

  if [ "$artifact_status" = "canonical" ]; then
    [ -s /tmp/source_manifest.json ] || {
      echo "ERROR: canonical publication requires source_manifest.json" >&2
      return 3
    }
    [ -s /tmp/repo_shas.json ] || {
      echo "ERROR: canonical publication requires repo_shas.json" >&2
      return 1
    }
    [ -s /tmp/ssa_build_provenance.json ] || {
      echo "ERROR: canonical publication requires ssa_build_provenance.json" >&2
      return 1
    }
    snapshot_dir=$(mktemp -d /tmp/mg-source-manifest.XXXXXX) || return 3
    snapshot="$snapshot_dir/source_manifest.json"
    # This EXIT trap belongs only to the publishing subshell.
    trap 'rm -f -- "$snapshot"; rmdir -- "$snapshot_dir"' EXIT
  fi
  mg_write_shard_provenance "$artifact_status" "$completion_status" \
    /tmp/shard_provenance.json "$partition" "$snapshot" "$prepared_digest" || return "$?"
  if [ -n "$snapshot" ]; then
    mg_upload_required_sidecar "$snapshot" "${destination_prefix}/source_manifest.json" || return 3
    if ! cmp -s "$snapshot" /tmp/source_manifest.json; then
      echo "ERROR: source manifest changed during sidecar publication" >&2
      return 3
    fi
  fi
  mg_upload_required_sidecar \
    /tmp/shard_provenance.json "${destination_prefix}/shard_provenance.json" || return 1
  if [ -z "$snapshot" ]; then
    mg_upload_optional_sidecar \
      /tmp/source_manifest.json "${destination_prefix}/source_manifest.json" || return 1
  fi
  if [ "$partition" != held ]; then
    mg_upload_optional_sidecar \
      /tmp/repo_shas.json "${destination_prefix}/repo_shas.json" || return 1
    if [ -n "${MG_SHARD_CLONE_ERRORS:-}" ]; then
      mg_upload_optional_sidecar "$MG_SHARD_CLONE_ERRORS" \
        "${destination_prefix}/clone_errors.json" || return 1
    fi
  fi
  mg_upload_optional_sidecar \
    /tmp/mg_activation_status.json \
    "${destination_prefix}/mg_activation_status.json" || return 1
  mg_upload_optional_sidecar \
    /tmp/ssa_build_provenance.json "$ssa_build_destination" || return 1
  mg_upload_optional_sidecar \
    /tmp/ssa_health.txt "${destination_prefix}/ssa_health.txt" || return 1
)

mg_finalize_report_provenance() {
  local report_dir="$1"
  local artifact_status="$2"
  local completion_status="$3"
  local path
  for path in "$report_dir"/mg_*.json; do
    if { [ -e "$path" ] || [ -L "$path" ]; } && [ ! -f "$path" ]; then
      echo "ERROR: cannot finalize non-regular report ${path##*/}" >&2
      return 1
    fi
  done
  python3 -m scripts.ec2.shard_repository_outcome finalize-provenance \
    "$report_dir" "$artifact_status" "$completion_status" /tmp/source_manifest.json
}

mg_publish_failed_attempt() {
  local report_dir="$1"
  local destination_prefix="$2"
  local reports_destination="${3:-${destination_prefix}/reports/}"
  if find "$report_dir" -maxdepth 1 -name 'mg_*.json' -print -quit 2>/dev/null | grep -q .; then
    mg_finalize_report_provenance "$report_dir" diagnostic-only failed || return 1
  fi
  mg_publish_provenance_sidecars "$destination_prefix" diagnostic-only failed || return 1
  aws s3 sync "$report_dir/" "$reports_destination" \
    --exclude "oss_round*/*" --region "$REGION" || return 1
}

if [ "${BASH_SOURCE[0]}" = "$0" ]; then
  if [ "${1:-}" != "publish-sidecars" ] || [ "$#" -ne 4 ]; then
    echo "usage: provenance_upload.sh publish-sidecars PREFIX STATUS COMPLETION" >&2
    exit 2
  fi
  mg_publish_provenance_sidecars "$2" "$3" "$4"
fi
