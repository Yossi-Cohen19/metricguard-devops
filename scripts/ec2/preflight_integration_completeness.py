#!/usr/bin/env python3
"""Integration-completeness preflight: every accepted input must be in the candidate.

R7-008 / decision Q18 (Yossi 2026-09-25): "every accepted head in a register
must be an ancestor of the candidate SHA, or carry a recorded drop, before a
round launches".  Round1057's R7 engine shipped without 11 accepted inputs
because nothing compared the accepted-input list with the candidate; this
checker is that comparison, and the active-findings launcher runs it before it
touches AWS.

The register is the ``accepted_inputs`` array of
``Reports/audits/fp_campaign/RULINGS_REGISTER.json``.  Each row names the
accepted engine commit (``accepted_head``), the latest commit of the accepted
line (``accepted_tip``; the head -> tip delta is normally records only), and a
typed ``disposition``:

* ``integrated`` -- ``accepted_tip`` is an ancestor of the candidate; or
  ``accepted_head`` is and the head -> tip delta touches record paths only;
  or, with ``via: "union"``, the named union commit is an ancestor and the
  row cites the recorded ``equivalence`` audit.  An optional ``sha`` (the
  merge that brought the input in) must itself be an ancestor.
* ``re_implemented`` (``shas``) / ``superseded_by`` (``sha`` or ``shas`` +
  ``equivalence_check``) -- every named commit is an ancestor, and
  ``required_identifiers`` (mandatory for these two) are all present while
  every ``absent_identifiers`` entry is absent at the candidate.
* ``dropped`` (``ruling_id``) / ``priced`` (``lock_table_row`` + ``ruling_id``)
  -- the ruling id must exist in the register's ``rulings`` or ``decisions``.
* ``pending`` -- never passes.  An integration lane that leaves inputs "not
  reached" writes ``pending`` rows, so an incomplete integration cannot end
  silently.

Identifiers are checked for every disposition that claims the behaviour is in
the candidate (integrated rows included, when they list any), by
``git grep`` at the candidate over ``metricguard/`` (or the entry's ``path``).

Register completeness: every ``ACCEPTED as session-8 input #N ... at `<sha>```
heading and every ``input #N is now `<sha>``` supersession in
``CAMPAIGN_MONITOR.md`` must have exactly one register row for ``#N`` whose
``accepted_tip`` descends from the latest SHA the monitor names for it.

Read-only: git plumbing only (rev-parse, cat-file, merge-base, grep, diff);
never fetches, never pushes, never calls AWS.  Exit status: 0 complete (or
waived by ``--waiver <register ruling id>``), 1 incomplete, 2 usage error
(unresolvable candidate, unreadable register, refused waiver).
"""

from __future__ import annotations

import argparse
import datetime as _dt
import hashlib
import json
import re
import subprocess
import sys
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any

ROOT = Path(__file__).resolve().parents[2]
REGISTER_RELATIVE = "Reports/audits/fp_campaign/RULINGS_REGISTER.json"
MONITOR_RELATIVE = "Reports/audits/fp_campaign/CAMPAIGN_MONITOR.md"
SCHEMA = "metricguard.integration_completeness.v1"
DIGEST_PREFIX = "integration_completeness_digest"
DISPOSITION_KINDS = (
    "integrated", "re_implemented", "superseded_by", "dropped", "priced", "pending",
)
# Dispositions that claim the input's behaviour is present in the candidate;
# their identifier lists are checked at the candidate.
_BEHAVIOUR_PRESENT = ("integrated", "re_implemented", "superseded_by")
_SHA_RE = re.compile(r"[0-9a-f]{7,40}")
ACCEPTED_HEADING_RE = re.compile(
    r"ACCEPTED as session-8 input #(\d+)\b[^`\n]*?\bat `([0-9a-f]{7,40})`"
)
SUPERSESSION_RE = re.compile(r"\binput #(\d+) is now `([0-9a-f]{7,40})`")
# The 2026-09-23 final-head staging accepted inputs #47-#51 with a second
# phrasing ("Coordinator labels final 44ba9a17 **ACCEPTED_FOR_ROUND1057_
# CANDIDATE_PROVISIONAL** as input #47"); it names the SHA before the number.
PROVISIONAL_ACCEPT_RE = re.compile(
    r"\blabels (?:final |tip )?`?([0-9a-f]{7,40})`?\s*"
    r"\*\*ACCEPTED_FOR_ROUND1057_CANDIDATE_[A-Z_]+\*\*,?\s*(?:as\s+)?input #(\d+)\b"
)


class UsageError(Exception):
    """The check could not be run (exit 2), as opposed to a failed check (exit 1)."""


@dataclass(frozen=True)
class Identifier:
    text: str
    path: str = "metricguard/"
    word: bool = True

    @classmethod
    def parse(cls, raw: Any) -> Identifier:
        if isinstance(raw, str) and raw:
            return cls(raw)
        if isinstance(raw, dict) and isinstance(raw.get("text"), str) and raw["text"]:
            path = raw.get("path", "metricguard/")
            word = raw.get("word", True)
            if not isinstance(path, str) or not path or not isinstance(word, bool):
                raise ValueError(f"malformed identifier entry {raw!r}")
            return cls(raw["text"], path, word)
        raise ValueError(f"malformed identifier entry {raw!r}")

    def label(self) -> str:
        return self.text if self.path == "metricguard/" else f"{self.text} [{self.path}]"


class Git:
    """Read-only git plumbing against one repository."""

    def __init__(self, repo: Path) -> None:
        self.repo = repo
        self._ancestor: dict[tuple[str, str], bool] = {}
        self._resolved: dict[str, str | None] = {}
        self._counts: dict[tuple[str, Identifier], int] = {}

    def run(self, *args: str, check: bool = True) -> subprocess.CompletedProcess[str]:
        result = subprocess.run(
            ["git", "-C", str(self.repo), *args],
            capture_output=True, text=True, timeout=600, check=False,
        )
        if check and result.returncode != 0:
            raise UsageError(f"git {' '.join(args)} failed: {result.stderr.strip()}")
        return result

    def resolve(self, rev: str) -> str | None:
        """Full commit SHA for ``rev``, or None when the object is absent."""
        if rev not in self._resolved:
            result = self.run("rev-parse", "--verify", "--quiet", f"{rev}^{{commit}}", check=False)
            self._resolved[rev] = result.stdout.strip() if result.returncode == 0 else None
        return self._resolved[rev]

    def is_ancestor(self, ancestor: str, descendant: str) -> bool:
        key = (ancestor, descendant)
        if key not in self._ancestor:
            result = self.run("merge-base", "--is-ancestor", ancestor, descendant, check=False)
            if result.returncode not in (0, 1):
                raise UsageError(
                    f"git merge-base --is-ancestor {ancestor} {descendant}: {result.stderr.strip()}"
                )
            self._ancestor[key] = result.returncode == 0
        return self._ancestor[key]

    def changed_paths(self, old: str, new: str) -> list[str]:
        return [p for p in self.run("diff", "--name-only", old, new).stdout.splitlines() if p]

    def count(self, rev: str, ident: Identifier) -> int:
        """Occurrences of one identifier at ``rev`` (served from the prefetch cache)."""
        key = (rev, ident)
        if key not in self._counts:
            self.prefetch(rev, [ident])
        return self._counts[key]

    def prefetch(self, rev: str, idents: list[Identifier]) -> None:
        """Count many identifiers with as few ``git grep`` calls as is exact.

        Pure-word identifiers sharing a path are counted by one ``-o -w`` grep:
        two whole-word matches of different words can never overlap, so every
        occurrence is reported.  Anything else (regex source text, dotted
        names) gets its own grep, because ``-o`` resumes after a match and would
        hide an overlapping occurrence of a different pattern.
        """
        batched: dict[str, set[str]] = {}
        for ident in idents:
            if (rev, ident) in self._counts:
                continue
            if ident.word and re.fullmatch(r"\w+", ident.text):
                batched.setdefault(ident.path, set()).add(ident.text)
            else:
                self._grep(rev, ident.path, ident.word, [ident.text])
        for path, texts in batched.items():
            self._grep(rev, path, True, sorted(texts))

    def _grep(self, rev: str, path: str, word: bool, texts: list[str]) -> None:
        found = dict.fromkeys(texts, 0)
        args = ["grep", "-o", "-F", "-I", "--no-color"]
        if word:
            args.append("-w")
        for text in texts:
            args.extend(["-e", text])
        args.extend([rev, "--", path])
        result = self.run(*args, check=False)
        if result.returncode not in (0, 1):
            raise UsageError(f"git grep at {rev} -- {path}: {result.stderr.strip()}")
        prefix = f"{rev}:"
        for line in result.stdout.splitlines():
            body = line[len(prefix):] if line.startswith(prefix) else line
            _path, sep, match = body.partition(":")
            if sep and match in found:
                found[match] += 1
        for text, n in found.items():
            self._counts[(rev, Identifier(text, path, word))] = n


def is_record_path(path: str) -> bool:
    """A path whose change cannot alter scan behaviour: campaign records and evidence."""
    first = path.split("/", 1)[0]
    return (
        path.endswith(".md")
        or first in ("Reports", "yossi-docs")
        or first.startswith(".s8")
        or first.startswith(".lane")
    )


@dataclass
class RowResult:
    index: int
    input_no: int | None
    input: str
    family: str
    accepted_tip: str
    disposition: str
    ok: bool = True
    reasons: list[str] = field(default_factory=list)
    notes: list[str] = field(default_factory=list)

    def fail(self, reason: str) -> None:
        self.ok = False
        self.reasons.append(reason)

    def as_json(self) -> dict[str, Any]:
        return {
            "index": self.index, "input_no": self.input_no, "input": self.input,
            "family": self.family, "accepted_tip": self.accepted_tip,
            "disposition": self.disposition, "status": "pass" if self.ok else "fail",
            "reasons": self.reasons, "notes": self.notes,
        }


def _sha_field(row: dict[str, Any], name: str) -> str:
    value = row.get(name)
    if not isinstance(value, str) or not _SHA_RE.fullmatch(value):
        raise ValueError(f"{name} must be a 7-40 hex commit id, got {value!r}")
    return value


def register_ids(register: dict[str, Any]) -> set[str]:
    """Ruling and decision ids a ``dropped`` / ``priced`` / waiver may cite."""
    ids: set[str] = set()
    for section in ("rulings", "decisions"):
        for entry in register.get(section) or []:
            if isinstance(entry, dict) and isinstance(entry.get("id"), str) and entry["id"]:
                ids.add(entry["id"])
    return ids


def _identifier_list(row: dict[str, Any], name: str) -> list[Any]:
    value = row.get(name)
    if value is None:
        return []
    if not isinstance(value, list):
        raise ValueError(f"{name} must be a list, got {type(value).__name__}")
    return value


def _check_identifiers(
    git: Git, candidate: str, row: dict[str, Any], result: RowResult, *, mandatory: bool
) -> None:
    try:
        required = [Identifier.parse(x) for x in _identifier_list(row, "required_identifiers")]
        absent = [Identifier.parse(x) for x in _identifier_list(row, "absent_identifiers")]
    except ValueError as exc:
        result.fail(str(exc))
        return
    if mandatory and not required:
        result.fail(f"{result.disposition} needs required_identifiers to prove the behaviour")
        return
    git.prefetch(candidate, [*required, *absent])
    for ident in required:
        if git.count(candidate, ident) == 0:
            result.fail(f"required identifier absent at candidate: {ident.label()}")
    for ident in absent:
        n = git.count(candidate, ident)
        if n:
            result.fail(f"withdrawn identifier still present at candidate ({n}x): {ident.label()}")


def _require_commits(git: Git, candidate: str, shas: list[str], result: RowResult, what: str) -> None:
    for sha in shas:
        if not isinstance(sha, str) or not _SHA_RE.fullmatch(sha):
            result.fail(f"{what} names a malformed commit id {sha!r}")
        elif git.resolve(sha) is None:
            result.fail(f"{what} commit {sha} is not in this repository")
        elif not git.is_ancestor(sha, candidate):
            result.fail(f"{what} commit {sha} is not an ancestor of the candidate")


def check_row(
    git: Git, candidate: str, index: int, row: dict[str, Any], ids: set[str]
) -> RowResult:
    disposition = row.get("disposition")
    kind = disposition.get("kind") if isinstance(disposition, dict) else None
    input_no = row.get("input_no")
    result = RowResult(
        index=index,
        input_no=input_no if isinstance(input_no, int) and not isinstance(input_no, bool) else None,
        input=str(row.get("input") or (f"#{input_no}" if isinstance(input_no, int) else "-")),
        family=str(row.get("family") or "?"),
        accepted_tip=str(row.get("accepted_tip") or "?"),
        disposition=str(kind or disposition),
    )
    if input_no is not None and result.input_no is None:
        result.fail(f"input_no must be an integer or null, got {input_no!r}")
    if kind not in DISPOSITION_KINDS:
        result.fail(f"unknown disposition {disposition!r}")
        return result
    assert isinstance(disposition, dict)
    try:
        head = _sha_field(row, "accepted_head")
        tip = _sha_field(row, "accepted_tip")
    except ValueError as exc:
        result.fail(str(exc))
        return result
    for sha in (head, tip):
        if git.resolve(sha) is None:
            result.fail(f"accepted commit {sha} is not in this repository")
    if not result.ok:
        return result

    if kind == "pending":
        result.fail("pending: the accepted input is not integrated")
        return result
    if kind in ("dropped", "priced"):
        ruling = disposition.get("ruling_id")
        if not isinstance(ruling, str) or ruling not in ids:
            result.fail(f"{kind} needs a ruling_id present in the register, got {ruling!r}")
        if kind == "priced" and not (
            isinstance(disposition.get("lock_table_row"), str) and disposition["lock_table_row"]
        ):
            result.fail("priced needs a lock_table_row")
        return result

    if kind == "integrated":
        via = disposition.get("via")
        merge_sha = disposition.get("sha")
        if merge_sha is not None:
            _require_commits(git, candidate, [merge_sha], result, "integration")
        if via == "union":
            if merge_sha is None:
                result.fail("integrated via union needs the union sha")
            if not (isinstance(disposition.get("equivalence"), str) and disposition["equivalence"]):
                result.fail("integrated via union needs the recorded equivalence audit")
            if result.ok and not git.is_ancestor(tip, candidate):
                result.notes.append(f"landed through union {merge_sha}")
        elif via is not None:
            result.fail(f"unknown integration route via={via!r}")
        elif git.is_ancestor(tip, candidate):
            pass
        elif not git.is_ancestor(head, candidate):
            result.fail("accepted tip and head are not ancestors of the candidate")
        elif not git.is_ancestor(head, tip):
            result.fail("accepted tip does not descend from the accepted head")
        else:
            engine_paths = [p for p in git.changed_paths(head, tip) if not is_record_path(p)]
            if engine_paths:
                result.fail(
                    "accepted head is integrated but the head->tip delta is not records-only: "
                    + ", ".join(engine_paths[:5])
                )
            else:
                result.notes.append("head integrated; head->tip delta is records only")
    elif kind == "re_implemented":
        shas = disposition.get("shas")
        if not isinstance(shas, list) or not shas:
            result.fail("re_implemented needs the non-empty list of re-implementing shas")
        else:
            _require_commits(git, candidate, shas, result, "re-implementation")
    elif kind == "superseded_by":
        shas = disposition.get("shas")
        if shas is None and disposition.get("sha") is not None:
            shas = [disposition["sha"]]
        if not isinstance(shas, list) or not shas:
            result.fail("superseded_by needs the superseding sha(s)")
        else:
            _require_commits(git, candidate, shas, result, "superseding")
        if not (
            isinstance(disposition.get("equivalence_check"), str)
            and disposition["equivalence_check"]
        ):
            result.fail("superseded_by needs an equivalence_check")
    if kind in _BEHAVIOUR_PRESENT:
        _check_identifiers(git, candidate, row, result, mandatory=kind != "integrated")
    return result


def monitor_claims(text: str) -> dict[int, list[tuple[int, str, str]]]:
    """Every monitor acceptance / supersession, per input number, in line order."""
    claims: dict[int, list[tuple[int, str, str]]] = {}
    for lineno, line in enumerate(text.splitlines(), 1):
        for pattern, kind in ((ACCEPTED_HEADING_RE, "accepted"), (SUPERSESSION_RE, "superseded")):
            for match in pattern.finditer(line):
                claims.setdefault(int(match.group(1)), []).append((lineno, match.group(2), kind))
        for match in PROVISIONAL_ACCEPT_RE.finditer(line):
            claims.setdefault(int(match.group(2)), []).append((lineno, match.group(1), "accepted"))
    return claims


def check_completeness(
    git: Git, rows: list[dict[str, Any]], monitor_text: str, monitor_label: str
) -> list[dict[str, Any]]:
    problems: list[dict[str, Any]] = []
    by_input: dict[int, list[dict[str, Any]]] = {}
    for row in rows:
        if isinstance(row, dict) and isinstance(row.get("input_no"), int):
            by_input.setdefault(row["input_no"], []).append(row)
    for number, claims in sorted(monitor_claims(monitor_text).items()):
        lineno, named, _kind = claims[-1]
        record = f"{monitor_label}:{lineno}"
        matches = by_input.get(number, [])
        if len(matches) != 1:
            problems.append({
                "input": f"#{number}", "tip": named,
                "reason": (
                    f"monitor accepts #{number} at {named} ({record}) but the register has "
                    f"{len(matches)} rows for it (exactly one required)"
                ),
            })
            continue
        tip = matches[0].get("accepted_tip")
        if git.resolve(named) is None:
            reason = f"monitor-named commit {named} ({record}) is not in this repository"
        elif not isinstance(tip, str) or git.resolve(tip) is None:
            reason = f"register row for #{number} has no resolvable accepted_tip"
        elif not git.is_ancestor(named, tip):
            reason = (
                f"register accepted_tip {tip} does not descend from the monitor's latest "
                f"named commit {named} ({record})"
            )
        else:
            continue
        problems.append({"input": f"#{number}", "tip": str(tip), "reason": reason})
    return problems


def _behaviour_identifiers(rows: list[Any]) -> list[Identifier]:
    """Every well-formed identifier a behaviour-present row lists (one batched grep)."""
    idents: list[Identifier] = []
    for row in rows:
        disposition = row.get("disposition") if isinstance(row, dict) else None
        if not isinstance(disposition, dict) or disposition.get("kind") not in _BEHAVIOUR_PRESENT:
            continue
        try:
            raws = [*_identifier_list(row, "required_identifiers"),
                    *_identifier_list(row, "absent_identifiers")]
        except ValueError:
            continue  # check_row reports the malformed list against its row
        for raw in raws:
            try:
                idents.append(Identifier.parse(raw))
            except ValueError:
                continue  # check_row reports the malformed entry against its row
    return idents


def _sha256(path: Path) -> str:
    return hashlib.sha256(path.read_bytes()).hexdigest()


def run_check(
    repo: Path, candidate_rev: str, register_path: Path, monitor_path: Path, waiver: str
) -> dict[str, Any]:
    git = Git(repo)
    candidate = git.resolve(candidate_rev)
    if candidate is None:
        raise UsageError(f"candidate {candidate_rev!r} does not resolve to a commit in {repo}")
    try:
        register = json.loads(register_path.read_text(encoding="utf-8"))
    except (OSError, ValueError) as exc:
        raise UsageError(f"cannot read register {register_path}: {exc}") from exc
    rows = register.get("accepted_inputs") if isinstance(register, dict) else None
    if not isinstance(rows, list) or not rows:
        raise UsageError(f"register {register_path} has no accepted_inputs array")
    try:
        monitor_text = monitor_path.read_text(encoding="utf-8")
    except OSError as exc:
        raise UsageError(f"cannot read monitor {monitor_path}: {exc}") from exc
    ids = register_ids(register)
    if waiver and waiver not in ids:
        raise UsageError(
            f"waiver refused: {waiver!r} is not a ruling or decision id in {register_path} "
            "(MG_INTEGRATION_WAIVER takes a register ruling id, never free text)"
        )
    git.prefetch(candidate, _behaviour_identifiers(rows))
    results = [
        check_row(git, candidate, i, row, ids) if isinstance(row, dict)
        else RowResult(i, None, "-", "?", "?", "malformed", ok=False, reasons=["row is not an object"])
        for i, row in enumerate(rows)
    ]
    completeness = check_completeness(git, rows, monitor_text, monitor_path.name)
    failed = [r for r in results if not r.ok]
    incomplete = bool(failed or completeness)
    status = "PASS" if not incomplete else ("WAIVED" if waiver else "FAIL")
    register_sha = _sha256(register_path)
    numbered = sorted({r.input_no for r in results if r.input_no is not None})
    digest = (
        f"{DIGEST_PREFIX} candidate={candidate} register_sha256={register_sha} "
        f"rows={len(results)} numbered_inputs={len(numbered)} failed={len(failed)} "
        f"completeness_failures={len(completeness)} result={status}"
    )
    return {
        "schema": SCHEMA,
        "candidate": candidate,
        "candidate_rev": candidate_rev,
        "register": str(register_path),
        "register_sha256": register_sha,
        "monitor": str(monitor_path),
        "monitor_sha256": _sha256(monitor_path),
        "result": status,
        "waiver": waiver or None,
        "rows": [r.as_json() for r in results],
        "failed_inputs": [r.input for r in failed],
        "completeness_failures": completeness,
        "digest": digest,
        "checked_at": _dt.datetime.now(_dt.UTC).isoformat(timespec="seconds"),
    }


def render(report: dict[str, Any], verbose: bool) -> str:
    lines = [
        f"Integration completeness of {report['candidate']} "
        f"(register {report['register']}, {len(report['rows'])} rows)",
    ]
    shown = [r for r in report["rows"] if verbose or r["status"] == "fail"]
    if shown:
        lines.append("| input | family | tip | disposition | status | reason |")
        lines.append("|---|---|---|---|---|---|")
        for r in shown:
            reason = "; ".join(r["reasons"] or r["notes"]) or "-"
            lines.append(
                f"| {r['input']} | {r['family']} | {r['accepted_tip'][:9]} | "
                f"{r['disposition']} | {r['status']} | {reason} |"
            )
    for problem in report["completeness_failures"]:
        lines.append(f"REGISTER INCOMPLETE {problem['input']} {problem['tip'][:9]}: {problem['reason']}")
    if report["result"] == "WAIVED":
        lines.append(
            f"WAIVED by register ruling {report['waiver']}: the candidate is incomplete and "
            "the launch proceeds only under that ruling."
        )
    lines.append(report["digest"])
    return "\n".join(lines)


def record_round_manifest(path: Path, report: dict[str, Any], json_out: Path | None) -> None:
    """Merge the gate outcome into ROUND_MANIFEST.json (other keys preserved)."""
    manifest: Any = {}
    if path.exists():
        try:
            manifest = json.loads(path.read_text(encoding="utf-8"))
        except ValueError as exc:
            raise UsageError(f"refusing to rewrite malformed {path}: {exc}") from exc
        if not isinstance(manifest, dict):
            raise UsageError(f"refusing to rewrite {path}: not a JSON object")
    manifest["integration_completeness"] = {
        "schema": SCHEMA,
        "candidate": report["candidate"],
        "result": report["result"],
        "waiver": report["waiver"],
        "failed_inputs": report["failed_inputs"],
        "completeness_failures": len(report["completeness_failures"]),
        "register_sha256": report["register_sha256"],
        "monitor_sha256": report["monitor_sha256"],
        "report": str(json_out) if json_out else None,
        "digest": report["digest"],
        "checked_at": report["checked_at"],
    }
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps(manifest, indent=2, sort_keys=True) + "\n", encoding="utf-8")


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description=__doc__.split("\n\n", 1)[0])
    parser.add_argument("candidate", help="candidate commit (the launcher passes MG_SCAN_BRANCH)")
    parser.add_argument("--register", type=Path, default=None,
                        help=f"register JSON (default: <repo>/{REGISTER_RELATIVE})")
    parser.add_argument("--monitor", type=Path, default=None,
                        help=f"campaign monitor (default: <repo>/{MONITOR_RELATIVE})")
    parser.add_argument("--repo", type=Path, default=ROOT, help="git repository (default: this checkout)")
    parser.add_argument("--json", dest="json_out", type=Path, default=None, help="write the full report here")
    parser.add_argument("--round-manifest", type=Path, default=None,
                        help="merge the outcome into this ROUND_MANIFEST.json when the gate lets the launch proceed")
    parser.add_argument("--waiver", default="",
                        help="register ruling/decision id waiving an incomplete candidate (free text is refused)")
    parser.add_argument("--verbose", action="store_true", help="list every row, not only failures")
    args = parser.parse_args(argv)
    repo = args.repo.resolve()
    register = args.register or repo / REGISTER_RELATIVE
    monitor = args.monitor or repo / MONITOR_RELATIVE
    waiver = args.waiver.strip()
    try:
        report = run_check(repo, args.candidate, register, monitor, waiver)
        if args.json_out:
            args.json_out.parent.mkdir(parents=True, exist_ok=True)
            args.json_out.write_text(json.dumps(report, indent=2) + "\n", encoding="utf-8")
        print(render(report, args.verbose))
        if args.round_manifest and report["result"] in ("PASS", "WAIVED"):
            record_round_manifest(args.round_manifest, report, args.json_out)
    except UsageError as exc:
        print(f"ERROR integration completeness preflight: {exc}", file=sys.stderr)
        return 2
    if report["result"] == "FAIL":
        print(
            "FAIL integration completeness: accepted inputs are missing from the candidate "
            f"({', '.join(report['failed_inputs']) or 'register incomplete'})",
            file=sys.stderr,
        )
        return 1
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
