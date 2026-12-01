#!/usr/bin/env python3
"""Bind active-findings publication to the cloned and completed inventory."""

from __future__ import annotations

import argparse
import hashlib
import json
import os
import re
import shutil
import stat
import subprocess
import sys
import tempfile
from collections import Counter
from contextlib import ExitStack
from pathlib import Path
from typing import TYPE_CHECKING, Any, BinaryIO

from scripts.ec2 import stall_guard

if TYPE_CHECKING:
    from metricguard.core.ssa_health_contract import RepositoryHealth

MIXED_MARKER = "_FINISHED_WITH_EXCEPTIONS"
NAME = re.compile(r"[A-Za-z0-9._-]+")
SHA = re.compile(r"[0-9a-f]{40}")
DIGEST = re.compile(r"[0-9a-f]{64}")
CLONE_STDERR_LIMIT = 64 * 1024
DETAIL_LIMIT = 1024


def _load_object(path: Path, *, body: bytes | None = None) -> dict[str, Any]:
    def unique_keys(pairs: list[tuple[str, Any]]) -> dict[str, Any]:
        value = dict(pairs)
        if len(pairs) != len(value):
            raise ValueError(f"duplicate key in {path}")
        return value

    value = json.loads(path.read_bytes() if body is None else body, object_pairs_hook=unique_keys)
    if not isinstance(value, dict):
        raise ValueError(f"expected a JSON object in {path}")
    return value


def _inventory(manifest: dict[str, Any]) -> list[dict[str, Any]]:
    rows = manifest["repos"]
    if not isinstance(rows, list) or not rows:
        raise ValueError("empty or invalid repository inventory")
    for row in rows:
        name, url = row["name"], row["url"]
        if name in (".", "..") or not NAME.fullmatch(name) or not isinstance(url, str):
            raise ValueError("invalid repository inventory name or URL")
    names = {row["name"] for row in rows}
    if len(names) != len(rows) or len({row["url"] for row in rows}) != len(rows):
        raise ValueError("duplicate repository inventory")
    return rows


def _require_disjoint_report_names(rows: list[dict[str, Any]]) -> None:
    from scripts.audit.public_report_corpus import scan_artifact_names

    filenames = [filename for row in rows for filename in scan_artifact_names(row["name"])]
    if len(set(filenames)) != len(filenames):
        raise ValueError("planned repositories have overlapping report filenames")


def initialize_shas(shas_path: Path, repos: Path, urls: list[str]) -> None:
    rows = _inventory(stall_guard.load_manifest())
    _require_disjoint_report_names(rows)
    if [row["url"] for row in rows] != urls or any(repos.iterdir()):
        raise ValueError("checkout root and planned repository inventory must start clean")
    stall_guard.write_json(shas_path, {})


def record_sha(shas_path: Path, name: str, sha: str) -> None:
    shas = _load_object(shas_path)
    rows = _inventory(stall_guard.load_manifest())
    expected = {row["name"] for row in rows if row["status"] == "NOT_REACHED"}
    if name not in expected or name in shas or not SHA.fullmatch(sha):
        raise ValueError(f"invalid or duplicate verified checkout: {name}")
    shas[name] = sha
    stall_guard.write_json(shas_path, shas)


def _sanitize(text: str) -> str:
    text = re.sub(r"\x1b\[[0-?]*[ -/]*[@-~]", "", text)
    text = re.sub(r"(?i)([a-z][a-z0-9+.-]*://)[^\s/@'\"<>]+@", r"\1[redacted]@", text)
    text = re.sub(r"(?im)(authorization\s*:\s*).*", r"\1[redacted]", text)
    text = re.sub(r"\b(?:gh[pousr]_[A-Za-z0-9]+|github_pat_[A-Za-z0-9_]+)\b", "[redacted]", text)
    return "".join(char for char in text if char in "\n\t" or char.isprintable()).strip()


def record_clone_failure(name: str, code: int, stderr: Path) -> None:
    with stderr.open("rb") as stream:
        raw = stream.read(CLONE_STDERR_LIMIT + 1)
    diagnostic = _sanitize(raw[:CLONE_STDERR_LIMIT].decode(errors="replace"))
    if len(raw) > CLONE_STDERR_LIMIT:
        diagnostic += "\n[clone stderr truncated]"
    root = stall_guard.state_dir()
    sidecar = root / "clone_errors.json"
    errors = _load_object(sidecar) if sidecar.exists() else {}
    errors[name] = {"exit_code": code, "stderr": diagnostic}
    stall_guard.write_json(sidecar, errors)
    stall_guard.update_repo(
        name, status="CLONE_FAILED", scanned=False, exit_code=code,
        outcome="unavailable", reason="clone_failed", detail=diagnostic[:DETAIL_LIMIT],
    )


def _check_shard_inputs(
    status: dict[str, Any], rows: list[dict[str, Any]], shas: dict[str, Any],
    source: dict[str, Any], source_root: Path, wrapper_log: Path,
) -> set[str]:
    requested = os.environ["MG_SCAN_REQUESTED_ENGINE"]
    committed = os.environ["MG_ENGINE_COMMIT"]
    if (
        not SHA.fullmatch(requested) or committed != requested
        or status.get("schema_version") != "metricguard.repo_status.v1"
        or (status.get("round"), status.get("shard"), status.get("attempt"), status.get("engine"))
        != (os.environ["MG_SCAN_ROUND"], os.environ["MG_SCAN_SHARD_ID"],
            os.environ["MG_SCAN_ATTEMPT_ID"], requested)
        or not DIGEST.fullmatch(os.environ["MG_SCAN_SHARD_MAP_SHA256"])
        or source.get("schema_version") != "metricguard.source_manifest.v1"
        or source.get("manifest_id") != os.environ["MG_SOURCE_MANIFEST_ID"]
        or source.get("submodule_record_status") != "recorded"
    ):
        raise ValueError("shard, engine, map or source manifest identity is unavailable")
    expected_map = hashlib.sha256(
        "".join(row["url"] + "\n" for row in rows).encode()
    ).hexdigest()
    if expected_map != os.environ["MG_SCAN_SHARD_MAP_SHA256"]:
        raise ValueError("repository status inventory does not match the shard map")
    eligible = set()
    for row in rows:
        if row["status"] == "SCANNED" and row["scanned"] is True:
            if type(row.get("exit_code")) is not int or row["exit_code"] not in (0, 1, 4):
                raise ValueError(f"unearned scan result for {row['name']}")
            eligible.add(row["name"])
        elif not (
            row["status"] == "CLONE_FAILED" and row["scanned"] is False
            and type(row.get("exit_code")) is int and row["exit_code"] > 0
            and row.get("reason") == "clone_failed" and isinstance(row.get("detail"), str)
        ):
            raise ValueError(f"unearned repository outcome for {row['name']}")

    if status.get("not_scanned") != [row["url"] for row in rows if row["name"] not in eligible]:
        raise ValueError("repository status disagrees with the unscanned inventory")
    results = re.findall(
        r"^SCAN_RESULT repo=(\S+) [^\r\n]*?\bstatus=(\S+)",
        wrapper_log.read_text(errors="replace"), re.M,
    )
    if not eligible or Counter(results) != Counter((name, "OK") for name in eligible):
        raise ValueError("wrapper scan receipts do not match the completed inventory")
    entries = source["entries"]
    if (
        not isinstance(entries, dict) or set(shas) != eligible or set(entries) != eligible
        or {path.name for path in source_root.iterdir() if path.is_dir()} != eligible
    ):
        raise ValueError("verified clone, checkout, source manifest and scan sets disagree")
    for name, sha in shas.items():
        repo = source_root / name
        if repo.is_symlink() or not (repo / ".git").is_dir():
            raise ValueError(f"unverified checkout for {name}")
        head = subprocess.run(
            ["git", "--no-optional-locks", "-c", f"safe.directory={repo}", "-C", str(repo),
             "rev-parse", "HEAD"],
            capture_output=True, text=True, check=False,
        )
        if (
            not isinstance(sha, str) or not SHA.fullmatch(sha)
            or entries[name]["repository_commit"] != sha
            or head.returncode or head.stdout.strip() != sha
        ):
            raise ValueError(f"source manifest, checkout HEAD or verified SHA disagrees for {name}")
    return eligible


class ShardProvenanceError(ValueError):
    """A readable report disagrees with the shard's verified provenance."""


def _check_report_provenance(
    payload: dict[str, Any], path: Path, name: str, entry: dict[str, Any], source_digest: str,
) -> None:
    from metricguard.core.provenance import validate_canonical_provenance

    try:
        provenance = payload["provenance"]
        artifact = provenance["artifact"]
        source = provenance["source"]
        binding = source["manifest"]
        if (
            provenance["schema_version"] != "metricguard.report_provenance.v1"
            or (artifact["round_id"], artifact["shard_id"], artifact["attempt_id"])
            != (os.environ["MG_SCAN_ROUND"], os.environ["MG_SCAN_SHARD_ID"],
                os.environ["MG_SCAN_ATTEMPT_ID"])
            or (artifact["status"], artifact["completion_status"])
            != ("diagnostic-only", "in_progress")
            or provenance["engine"]["revision"] != os.environ["MG_ENGINE_COMMIT"]
            or provenance["rules"]["content_root"] != os.environ["MG_RULE_REVISION"]
            or binding["identity"] != os.environ["MG_SOURCE_MANIFEST_ID"]
            or binding["entry"] != name or binding["sha256"] != source_digest
            or (entry.get("repository_dirty") is True
                and binding.get("line_ending_normalization") != entry.get("line_ending_normalization"))
            or any(binding.get(key) != entry.get(key) or source.get(key) != entry.get(key)
                   for key in ("repository_commit", "repository_dirty", "source_archive_status"))
        ):
            raise ValueError("identity or source binding differs")
        validate_canonical_provenance({
            **provenance, "artifact": {**artifact, "completion_status": "completed"},
        })
    except (KeyError, TypeError, ValueError) as exc:
        raise ShardProvenanceError(
            f"{path.name}: report provenance is not bound to this scan: {exc}"
        ) from exc


def assess_report(
    paths: list[Path], name: str, entry: dict[str, Any], source_digest: str,
    source_root: Path | None, report_inputs: list[Path | None], raw_problems: list[str],
) -> tuple[str | None, list[str], RepositoryHealth | None, int, set[str]]:
    """Check a named set once, preserving full typed diagnostics."""
    from metricguard.core.report_kinds import is_developer_report, is_public_report
    from scripts.audit.public_report_corpus import DEVELOPER_REPORT_KIND, PUBLIC_REPORT_KIND
    from scripts.ec2.validate_ts_ssa_shard_health import _validate_report_health

    public_path, dev_path, _, _ = paths
    local = []
    payloads = []
    unstampable = set()
    for path in report_inputs:
        if path is None:
            payloads.append(None)
            continue
        try:
            with _open_regular_artifact(path) as stream:
                payload = json.loads(stream.read().decode("utf-8"))
        except Exception as exc:
            raw_problems.append(_failure_detail(path.name, exc))
            payloads.append(None)
            continue
        if not isinstance(payload, dict):
            local.append(f"{path.name}:root_not_object")
            unstampable.add(path.name)
            payloads.append(None)
            continue
        provenance = payload.get("provenance")
        if not isinstance(provenance, dict) or not isinstance(provenance.get("artifact"), dict):
            local.append(f"{path.name}:missing_artifact_provenance")
            unstampable.add(path.name)
            payloads.append(None)
            continue
        _check_report_provenance(payload, path, name, entry, source_digest)
        payloads.append(payload)
    if raw_problems:
        return "report_set_invalid", raw_problems, None, 0, unstampable
    local[:0] = [f"{path.name}:missing_or_empty" for path in paths
                 if not path.is_file() or not path.stat().st_size]
    public, developer = payloads
    if public is not None and (
        public.get("report_kind") != PUBLIC_REPORT_KIND or not is_public_report(public, public_path)
    ):
        local.append(f"{public_path.name}:public_report_shape_invalid")
    if developer is None:
        return "report_set_invalid", local, None, 0, unstampable
    if developer.get("report_kind") != DEVELOPER_REPORT_KIND or not is_developer_report(developer):
        local.append(f"{dev_path.name}:developer_report_shape_invalid")
        return "report_set_invalid", local, None, 0, unstampable
    if public is not None:
        scan = public.get("scan")
        if (
            not isinstance(scan, dict)
            or not isinstance(scan.get("scan_id"), str) or not scan["scan_id"]
            or scan["scan_id"] != developer.get("scan_id")
            or scan.get("repository_commit") != entry["repository_commit"]
        ):
            local.append(f"{name}:public_developer_pair_invalid")
    health, ssa_problems, blocks = _validate_report_health(developer, dev_path, source_root)
    reason = "report_set_invalid" if local else "ssa_receipt_invalid" if ssa_problems else None
    return reason, local + ssa_problems, health, blocks, unstampable


def _log_digest(path: Path) -> str:
    with _open_regular_artifact(path) as stream:
        return hashlib.file_digest(stream, "sha256").hexdigest()


def _failure_detail(name: str, error: Exception) -> str:
    first_line = (str(error).splitlines() or [""])[0]
    return _sanitize(f"{name}: {type(error).__name__}: {first_line}")[:DETAIL_LIMIT]


def _nonregular_file_error(mode: int, *, via_link: bool) -> OSError:
    kind = "symlink target mode" if via_link else "mode"
    return OSError(f"not a regular file ({kind} {stat.filemode(mode)})")


def _open_regular_artifact(path: Path) -> BinaryIO:
    def opener(filename: str, flags: int) -> int:
        # A path can change after inventorying it. In particular, an ordinary
        # read-only open of a FIFO waits for a writer before fstat can run.
        fd = os.open(filename, flags | os.O_NONBLOCK)
        try:
            mode = os.fstat(fd).st_mode
            if not stat.S_ISREG(mode):
                raise _nonregular_file_error(mode, via_link=path.is_symlink())
        except BaseException:
            os.close(fd)
            raise
        return fd

    return open(path, "rb", opener=opener)


def _copy_regular_artifact(source: Path, destination: Path) -> None:
    with _open_regular_artifact(source) as src, destination.open("wb") as dst:
        shutil.copyfileobj(src, dst)


def _is_regular_report_half(path: Path) -> bool:
    try:
        mode = path.lstat().st_mode
    except FileNotFoundError:
        return False
    via_link = stat.S_ISLNK(mode)
    if via_link:
        mode = path.stat().st_mode
    if not stat.S_ISREG(mode):
        raise _nonregular_file_error(mode, via_link=via_link)
    return True


def _stage_report_set(
    paths: list[Path], name: str, entry: dict[str, Any], source_digest: str,
    source_root: Path | None, source_path: Path, stage: Path, *, bind_log: bool,
) -> tuple[str | None, list[str], RepositoryHealth | None, int, str | None]:
    from metricguard.core.provenance import stamp_report_directory

    finished, held = (stage / partition / "reports" for partition in ("finished", "held"))
    log_name = paths[-1].name
    raw_problems: list[str] = []
    try:
        with ExitStack() as cleanup:
            try:
                draft = Path(cleanup.enter_context(tempfile.TemporaryDirectory(dir=stage)))
            except Exception as exc:
                raw_problems.append(_failure_detail(name, exc))
                draft = None
            staged = [draft / path.name for path in paths] if draft is not None else paths
            report_inputs = []
            for index, (source, copy) in enumerate(zip(paths, staged, strict=True)):
                report_half = index < 2
                readable = None
                try:
                    regular = _is_regular_report_half(source) if report_half else source.is_file()
                    if regular:
                        # If the draft cannot take the bytes, the source can
                        # still establish a foreign binding and refuse the shard.
                        readable = source
                        if draft is not None:
                            _copy_regular_artifact(source, copy)
                            readable = copy
                except Exception as exc:
                    raw_problems.append(_failure_detail(source.name, exc))
                if report_half:
                    report_inputs.append(readable)
            reason, problems, health, blocks, unstampable = assess_report(
                staged, name, entry, source_digest, source_root, report_inputs, raw_problems,
            )
            if not raw_problems and draft is not None:
                target = held if reason else finished
                # Shape refusals can leave one stampable half. Keep the refused
                # bytes away from the engine's strict JSON stamping glob.
                unstamped = {path: path.with_name(f".{path.name}.raw")
                             for path in staged[:2] if path.name in unstampable}
                for path, raw in unstamped.items():
                    path.replace(raw)
                if any(path.is_file() for path in staged[:2]):
                    stamp_report_directory(
                        draft, artifact_status="diagnostic-only" if reason else "canonical",
                        completion_status="failed" if reason else "completed",
                        source_manifest_path=source_path,
                    )
                for path, raw in unstamped.items():
                    raw.replace(path)
                log = draft / log_name
                digest = _log_digest(log) if bind_log and log.is_file() else None
                for artifact in staged:
                    if artifact.is_file():
                        artifact.replace(target / artifact.name)
                return reason, problems, health, blocks, digest
    except ShardProvenanceError:
        raise
    except Exception as exc:
        raw_problems.append(_failure_detail(", ".join(path.name for path in paths[:2]), exc))
    # Stamping only touched the draft. Keep each readable original even if
    # another path was unusable or a write to the draft had already succeeded.
    digest = None
    for path in paths:
        (finished / path.name).unlink(missing_ok=True)
        target = held / path.name
        target.unlink(missing_ok=True)
        try:
            if path.is_file():
                _copy_regular_artifact(path, target)
        except OSError as custody_error:
            target.unlink(missing_ok=True)
            raw_problems.append(_failure_detail(path.name, custody_error))
            continue
        if bind_log and path.name == log_name and target.is_file():
            try:
                digest = _log_digest(target)
            except OSError as log_error:
                raw_problems.append(_failure_detail(path.name, log_error))
    return "report_set_invalid", list(dict.fromkeys(raw_problems)), None, 0, digest


def _finalize_report_provenance(
    report_dir: Path, artifact_status: str, completion_status: str, source_path: Path,
) -> None:
    from metricguard.core.atomic_write import atomic_write_bytes
    from metricguard.core.provenance import stamp_report_directory

    # The stamper reopens by name. Give it only regular files created in a
    # private directory from descriptors checked at open time.
    with tempfile.TemporaryDirectory(prefix="mg-report-provenance-") as location:
        draft = Path(location)
        for path in sorted(report_dir.glob("mg_*.json")):
            try:
                _copy_regular_artifact(path, draft / path.name)
            except OSError as exc:
                raise OSError(f"cannot finalize report {path.name}: {exc}") from exc
        stamped = stamp_report_directory(
            draft, artifact_status=artifact_status, completion_status=completion_status,
            source_manifest_path=source_path,
        )
        for path in stamped:
            with _open_regular_artifact(path) as stream:
                atomic_write_bytes(report_dir / path.name, stream.read())
    print(f"finalized_report_provenance count={len(stamped)} status={artifact_status}")


def _write_mixed(
    stage: Path, status: dict[str, Any], outcomes: list[dict[str, Any]],
    identity: dict[str, Any], log_digest: str | None,
) -> None:
    counts = {key: sum(row["outcome"] == key for row in outcomes)
              for key in ("published", "held", "unavailable")}
    counts = {"expected": len(outcomes), "scanned": counts["published"] + counts["held"], **counts}
    rows_by_name = {row["name"]: row for row in outcomes}
    last = rows_by_name.get(identity["repo"])
    if last is None or last["outcome"] == "unavailable":
        raise ValueError("last scan identity is outside the completed inventory")
    final_log = stall_guard.final_log_receipt(identity)
    if final_log["status"] == "not_started":
        raise ValueError("mixed marker requires a started scan")
    if final_log["status"] == "available":
        if (
            final_log["canonical_log"] != f"mg_{identity['repo']}.scan_log"
            or final_log["shard_attempt"] != status["attempt"]
            or final_log["sha256"] != log_digest
        ):
            final_log = {
                "status": "unavailable",
                "reason": "last scan log does not match the report set",
            }

    status_path = stage / "repo_status.json"
    stall_guard.write_json(status_path, status)
    engine = os.environ["MG_ENGINE_COMMIT"]
    map_hash = os.environ["MG_SCAN_SHARD_MAP_SHA256"]
    count_message = " ".join(f"{key}={value}" for key, value in counts.items())
    stall_guard.write_json(stage / MIXED_MARKER, {
        "schema_version": "metricguard.shard_terminal.v2",
        "state": "FINISHED_WITH_EXCEPTIONS",
        "round": status["round"], "shard": status["shard"], "attempt": status["attempt"],
        "requested_engine": status["engine"], "engine": engine, "map": map_hash,
        "attempt_identity": identity, "final_log": final_log,
        "repo_status_sha256": hashlib.sha256(status_path.read_bytes()).hexdigest(),
        "repo_shas_sha256": hashlib.sha256((stage / "repo_shas.json").read_bytes()).hexdigest(),
        "counts": counts, "repos": outcomes,
        "message": (f"SHARD_{status['shard']}_FINISHED_WITH_EXCEPTIONS {count_message} "
                    f"engine={engine} map={map_hash} attempt={status['attempt']}\n"),
    })


def prepare_partition(
    report_dir: Path, source_root: Path, shas_path: Path, source_path: Path,
    wrapper_log: Path, stage: Path,
) -> None:
    status = stall_guard.load_manifest()
    rows = _inventory(status)
    _require_disjoint_report_names(rows)
    source_bytes = source_path.read_bytes()
    source_digest = hashlib.sha256(source_bytes).hexdigest()
    shas_bytes = shas_path.read_bytes()
    shas = _load_object(shas_path, body=shas_bytes)
    source = _load_object(source_path, body=source_bytes)
    stage.mkdir(parents=True, exist_ok=True)
    wrapper = stage / "wrapper.log"
    _copy_regular_artifact(wrapper_log, wrapper)
    eligible = _check_shard_inputs(status, rows, shas, source, source_root, wrapper)
    (stage / "repo_shas.json").write_bytes(shas_bytes)
    _stage_report_partition(
        report_dir, source_root, source_path, stage, status, eligible, source["entries"], source_digest,
    )
    (stage / "source_manifest.sha256").write_text(source_digest + "\n", encoding="ascii")


def _stage_report_partition(
    report_dir: Path, source_root: Path | None, source_path: Path, stage: Path,
    status: dict[str, Any], eligible: set[str], entries: dict[str, Any], source_digest: str,
) -> None:
    from scripts.audit.public_report_corpus import developer_report_name, scan_artifact_names
    from scripts.ec2.validate_ts_ssa_shard_health import coverage_tally_text

    expected = {path for name in eligible for path in scan_artifact_names(name)}
    extra = sorted(path.name for path in report_dir.glob("mg_*") if path.name not in expected)
    if extra:
        raise ValueError(f"unexpected report inventory: {', '.join(extra)}")
    for partition in ("finished", "held"):
        (stage / partition / "reports").mkdir(parents=True)
    identity = stall_guard.current_identity()
    outcomes, diagnostics, healths = [], {}, {}
    final_log_digest = None
    total_blocks = 0
    for row in status["repos"]:
        name = row["name"]
        if name in eligible:
            bind_log = name == identity["repo"]
            paths = [report_dir / filename for filename in scan_artifact_names(name)]
            reason, problems, health, blocks, log_digest = _stage_report_set(
                paths, name, entries[name], source_digest, source_root, source_path, stage, bind_log=bind_log,
            )
            if bind_log:
                final_log_digest = log_digest
            outcome = "held" if reason else "published"
            if problems:
                diagnostics[name] = problems
            elif health is not None:
                healths[developer_report_name(name)] = health
            total_blocks += blocks
            row.update(outcome=outcome, reason=reason,
                       detail=_sanitize(problems[0])[:DETAIL_LIMIT] if problems else None)
        outcomes.append({key: row[key] for key in ("name", "outcome", "reason", "detail")})
    if all(row["outcome"] == "published" for row in outcomes):
        upload_results = report_dir / "upload_results.txt"
        if upload_results.is_file():
            shutil.copyfile(upload_results, stage / "finished" / "reports" / upload_results.name)
        print(f"healthy reports={len(eligible)} ssa_blocks={total_blocks} {coverage_tally_text(healths)}")
        return
    stall_guard.write_json(stage / "repository_health.json", diagnostics)
    _write_mixed(stage, status, outcomes, identity, final_log_digest)
    print(f"finished_with_exceptions scanned={len(eligible)} held={len(diagnostics)}")


def prepare_report_set(stage: Path) -> None:
    """Seal the private staged reports before any of their objects are uploaded."""
    from scripts.audit.public_report_corpus import (
        PUBLICATION_SCHEMA,
        publication_identity,
        scan_artifact_names,
        validate_published_pair,
    )

    shas_path = stage / "repo_shas.json"
    raw_shas = shas_path.read_bytes()
    shas = _load_object(shas_path, body=raw_shas)
    manifest_path = stage / "provenance/source_manifest.json"
    raw_source = manifest_path.read_bytes()
    manifest = _load_object(manifest_path, body=raw_source)
    manifest_digest = hashlib.sha256(raw_source).hexdigest()
    identity = publication_identity({
        "round": os.environ["MG_SCAN_ROUND"],
        "shard": os.environ["MG_SCAN_SHARD_ID"],
        "attempt": os.environ["MG_SCAN_ATTEMPT_ID"],
        "engine": os.environ["MG_ENGINE_COMMIT"],
        "map": os.environ["MG_SCAN_SHARD_MAP_SHA256"],
        "repo_shas_sha256": hashlib.sha256(raw_shas).hexdigest(),
    })
    selected = sorted(shas)
    prefix = ""
    objects = {f"shard-{identity['shard']}.log": _report_set_file_digest(stage / "wrapper.log")}
    mixed_marker = stage / MIXED_MARKER
    if mixed_marker.is_file():
        marker = _load_object(mixed_marker)
        if publication_identity(marker) != identity:
            raise ValueError("staged mixed terminal has a different report set identity")
        selected = [row["name"] for row in marker["repos"] if row["outcome"] == "published"]
        prefix = f"attempt-{identity['attempt']}-finished/reports/"
    else:
        # Completed timing can use the guard's elapsed seconds as well as the wrapper's.
        objects["repo_status.json"] = _report_set_file_digest(stage / "repo_status.json")

    for repo in selected:
        names = scan_artifact_names(repo)
        paths = [stage / "finished/reports" / name for name in names]
        raw_public, raw_dev = (path.read_bytes() for path in paths[:2])
        validate_published_pair(
            _load_object(paths[0], body=raw_public), _load_object(paths[1], body=raw_dev),
            repo, shas[repo], identity, manifest, manifest_digest,
        )
        digests = [
            hashlib.sha256(raw_public).hexdigest(), hashlib.sha256(raw_dev).hexdigest(),
            *(_report_set_file_digest(path) for path in paths[2:]),
        ]
        objects.update((prefix + name, digest) for name, digest in zip(names, digests, strict=True))

    stall_guard.write_json(stage / "publication.json", {
        "schema_version": PUBLICATION_SCHEMA, **identity,
        "shard_provenance_sha256": _report_set_file_digest(stage / "provenance/shard_provenance.json"),
        "objects": objects,
    })


def _report_set_file_digest(path: Path) -> str:
    with _open_regular_artifact(path) as stream:
        if not stream.read(1):
            raise ValueError(f"empty staged publication object: {path.name}")
        stream.seek(0)
        return hashlib.file_digest(stream, "sha256").hexdigest()


def attach_report_set(stage: Path, terminal: Path) -> None:
    value = _load_object(terminal)
    publication = _load_object(stage / "publication.json")
    value["publication"] = publication
    stall_guard.write_json(terminal, value)
    for key, digest in publication["objects"].items():
        print(f"{digest}\t{key}")


def main() -> int:
    parser = argparse.ArgumentParser()
    commands = parser.add_subparsers(dest="command", required=True)
    initialize = commands.add_parser("initialize-shas")
    initialize.add_argument("shas", type=Path)
    initialize.add_argument("repos", type=Path)
    initialize.add_argument("urls", nargs="+")
    record = commands.add_parser("record-sha")
    record.add_argument("shas", type=Path)
    record.add_argument("name")
    record.add_argument("sha")
    failure = commands.add_parser("clone-failed")
    failure.add_argument("name")
    failure.add_argument("code", type=int)
    failure.add_argument("stderr", type=Path)
    partition = commands.add_parser("prepare")
    for argument in ("reports", "repos", "shas", "source", "wrapper", "stage"):
        partition.add_argument(argument, type=Path)
    seal = commands.add_parser("prepare-report-set")
    seal.add_argument("stage", type=Path)
    attach = commands.add_parser("attach-report-set")
    attach.add_argument("stage", type=Path)
    attach.add_argument("terminal", type=Path)
    finalize = commands.add_parser("finalize-provenance")
    finalize.add_argument("reports", type=Path)
    finalize.add_argument("artifact_status")
    finalize.add_argument("completion_status")
    finalize.add_argument("source", type=Path)
    args = parser.parse_args()
    try:
        if args.command == "initialize-shas":
            initialize_shas(args.shas, args.repos, args.urls)
        elif args.command == "record-sha":
            record_sha(args.shas, args.name, args.sha)
        elif args.command == "clone-failed":
            record_clone_failure(args.name, args.code, args.stderr)
        elif args.command == "prepare-report-set":
            prepare_report_set(args.stage)
        elif args.command == "attach-report-set":
            attach_report_set(args.stage, args.terminal)
        elif args.command == "finalize-provenance":
            _finalize_report_provenance(args.reports, args.artifact_status, args.completion_status, args.source)
        else:
            prepare_partition(args.reports, args.repos, args.shas, args.source, args.wrapper, args.stage)
    except (OSError, ValueError, TypeError, KeyError) as exc:
        print(f"repository outcome refused: {exc}", file=sys.stderr)
        return 1
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
