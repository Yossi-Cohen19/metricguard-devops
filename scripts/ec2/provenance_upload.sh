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
  local python_bin="${MG_PROVENANCE_PYTHON:-${VIRTUAL_ENV:+$VIRTUAL_ENV/bin/python}}"
  python_bin="${python_bin:-python3}"
  "$python_bin" - "$shas_path" "$output_path" "$repos_dir" "$manifest_id" "$submodule_record" <<'PY'
import json
import subprocess
import sys
from pathlib import Path

from metricguard.core.provenance import source_line_ending_receipt

shas_path, output_path, repos_dir, manifest_id, submodule_record = sys.argv[1:]
with open(shas_path, encoding="utf-8") as handle:
    repo_shas = json.load(handle)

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
        if isinstance(rows, list):
            record_status = "recorded"
            for row in rows:
                if not isinstance(row, dict):
                    continue
                submodules_by_repo.setdefault(str(row.get("repo", "")), []).append(
                    {
                        "path": row.get("submodule_path"),
                        "url": row.get("url"),
                        "commit": row.get("commit"),
                    }
                )

entries = {}
for name, commit in sorted(repo_shas.items()):
    repo_path = Path(repos_dir) / name
    status = subprocess.run(
        ["git", "-C", str(repo_path), "status", "--porcelain", "--untracked-files=all"],
        check=False,
        capture_output=True,
        text=True,
    )
    dirty = None if status.returncode else bool(status.stdout)
    normalization = (
        source_line_ending_receipt(repo_path, commit)
        if dirty is True else None
    )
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
PY
}

mg_write_shard_provenance() {
  local artifact_status="$1"
  local completion_status="$2"
  local output="${3:-/tmp/shard_provenance.json}"
  local manifest_status="missing"
  local manifest_sha256=""
  local engine_revision="${HEAD_SHA:-${MG_ENGINE_COMMIT:-}}"

  if [ -s /tmp/source_manifest.json ]; then
    manifest_status="present"
    manifest_sha256=$(sha256sum /tmp/source_manifest.json | awk '{print $1}')
  fi
  python3 - "$output" "$artifact_status" "$completion_status" \
    "$manifest_status" "$manifest_sha256" "$engine_revision" <<'PY'
import json
import os
import sys

(
    output,
    artifact_status,
    completion_status,
    manifest_status,
    manifest_sha256,
    engine_revision,
) = sys.argv[1:]
document = {
    "schema_version": "metricguard.shard_provenance.v1",
    "engine": {
        "requested_revision": os.environ.get("MG_SCAN_REQUESTED_ENGINE", ""),
        "revision": engine_revision or None,
    },
    "rules": {"content_root": os.environ.get("MG_RULE_REVISION") or None},
    "source_manifest": {
        "status": manifest_status,
        "identity": os.environ.get("MG_SOURCE_MANIFEST_ID") or None,
        "sha256": manifest_sha256 or None,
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
        "repo_shas": os.path.isfile("/tmp/repo_shas.json"),
        "source_manifest": os.path.isfile("/tmp/source_manifest.json"),
        "activation": os.path.isfile("/tmp/mg_activation_status.json"),
        "ssa_build": os.path.isfile("/tmp/ssa_build_provenance.json"),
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

mg_publish_provenance_sidecars() {
  local destination_prefix="$1"
  local artifact_status="$2"
  local completion_status="$3"
  local ssa_build_destination="${4:-${destination_prefix}/ssa_build_provenance.json}"

  if [ "$artifact_status" = "canonical" ]; then
    [ -s /tmp/source_manifest.json ] || {
      echo "ERROR: canonical publication requires source_manifest.json" >&2
      return 1
    }
    [ -s /tmp/repo_shas.json ] || {
      echo "ERROR: canonical publication requires repo_shas.json" >&2
      return 1
    }
    [ -s /tmp/ssa_build_provenance.json ] || {
      echo "ERROR: canonical publication requires ssa_build_provenance.json" >&2
      return 1
    }
  fi
  mg_write_shard_provenance "$artifact_status" "$completion_status"
  mg_upload_required_sidecar \
    /tmp/shard_provenance.json "${destination_prefix}/shard_provenance.json" || return 1
  mg_upload_optional_sidecar \
    /tmp/source_manifest.json "${destination_prefix}/source_manifest.json" || return 1
  mg_upload_optional_sidecar \
    /tmp/repo_shas.json "${destination_prefix}/repo_shas.json" || return 1
  mg_upload_optional_sidecar \
    /tmp/mg_activation_status.json \
    "${destination_prefix}/mg_activation_status.json" || return 1
  mg_upload_optional_sidecar \
    /tmp/ssa_build_provenance.json "$ssa_build_destination" || return 1
  mg_upload_optional_sidecar \
    /tmp/ssa_health.txt "${destination_prefix}/ssa_health.txt" || return 1
}

mg_finalize_report_provenance() {
  local report_dir="$1"
  local artifact_status="$2"
  local completion_status="$3"
  python3 -m metricguard.core.provenance "$report_dir" \
    --artifact-status "$artifact_status" \
    --completion-status "$completion_status" \
    --source-manifest /tmp/source_manifest.json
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
