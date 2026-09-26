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
  ``accepted_head`` is and the head -> tip delta touches record paths only.
  With ``via: "union"`` the input landed through a prepared union commit
  (``sha``) instead: the union must be an ancestor, the row must cite the
  recorded ``equivalence`` audit, and ``required_identifiers`` are mandatory
  and must be present at the accepted tip, at the union and at the candidate
  while absent where the lane forked from the union's line -- which ties the
  union to the lane's own code.  An optional ``sha`` on a plain integrated row
  (the merge that brought the input in) must itself be an ancestor.
* ``re_implemented`` (``shas``) / ``superseded_by`` (``sha`` or ``shas`` +
  ``equivalence_check``) -- every named commit is an ancestor of the
  candidate and NOT an ancestor of the accepted head (an earlier version of
  the input cannot stand in for the accepted one); ``required_identifiers``
  (mandatory) are all present at the candidate and absent where the accepted
  tip and each named commit fork; every ``absent_identifiers`` entry is absent
  at the candidate.
* ``dropped`` (``ruling_id``) / ``priced`` (``lock_table_row`` + ``ruling_id``)
  -- the ruling id must exist in the register's ``rulings`` or ``decisions``.
* ``pending`` -- never passes.  An integration lane that leaves inputs "not
  reached" writes ``pending`` rows, so an incomplete integration cannot end
  silently.

Identifiers are counted in code only: ``git grep`` at the candidate over
``metricguard/`` (or the entry's ``path``), excluding documentation and data
files (``*.md``, ``*.txt``, ``*.json``, ``*.jsonl``, ``metricguard/memory/``)
and comment-only lines, so a reverted function still named in a comment or a
memory note does not count.

Register completeness has two sources and a coverage rule:

* every acceptance the campaign monitor records -- ``ACCEPTED as session-8
  input #N ... at `<sha>```, ``input #N is now `<sha>```, ``labels <sha>
  **ACCEPTED_FOR_ROUND1057_CANDIDATE_*** as input #N`` (exact commit), and the
  looser headings ``round1057 ACCEPTED INPUT #N``, ``round1057 INPUT(S) #N``,
  ``ACCEPTED -- session-8 input #N``, ``ACCEPTED (session-8 input #N)``,
  ``(accepted inputs: N)``, ``**ACCEPTED_FOR_ROUND1057_CANDIDATE_*** as input
  #N`` and ``session-8 input #N record updated`` (any commit the line, or its
  section, names) -- needs exactly one register row for ``#N`` whose
  ``accepted_tip`` descends from the latest commit the monitor names for it;
* every line of the W14 accepted-head table
  (``evidence/round1057_r7_report_audit/integration/accepted.tsv``) needs
  exactly one register row of that family whose ``accepted_tip`` descends
  from that head;
* every register row must be covered by one of the two sources, or be listed
  in ``COVERAGE_EXEMPTIONS`` below (a reviewed, pinned list; empty today).

Waiver: the only override is ``--waiver <id>`` naming a register entry (in
``integration_waivers``, ``rulings`` or ``decisions``) that EXPLICITLY waives
this gate -- ``"waives": "integration_completeness"`` -- for THIS candidate
(``"candidate": "<sha>"``) or THIS round (``"round": "<name>"``, matched
against ``--round``), and lists in ``"inputs"`` every failing input it waives
(``#N``, or the family of an unnumbered input).  Any other id is refused
(exit 2); a waiver that leaves a failing input unnamed does not pass (exit 1).

Read-only: git plumbing only (rev-parse, merge-base, grep, diff); never
fetches, never pushes, never calls AWS.  Runs on the host's ``python3`` (3.9
on macOS).  Exit status: 0 complete or fully waived, 1 incomplete, 2 usage
error (unresolvable candidate, unreadable register, refused waiver).
"""

from __future__ import annotations

import argparse
import hashlib
import json
import re
import subprocess
import sys
import time
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any

ROOT = Path(__file__).resolve().parents[2]
REGISTER_RELATIVE = "Reports/audits/fp_campaign/RULINGS_REGISTER.json"
MONITOR_RELATIVE = "Reports/audits/fp_campaign/CAMPAIGN_MONITOR.md"
ACCEPTED_TSV_RELATIVE = (
    "Reports/audits/fp_campaign/evidence/round1057_r7_report_audit/integration/accepted.tsv"
)
SCHEMA = "metricguard.integration_completeness.v2"
DIGEST_PREFIX = "integration_completeness_digest"
WAIVER_KIND = "integration_completeness"
DISPOSITION_KINDS = (
    "integrated", "re_implemented", "superseded_by", "dropped", "priced", "pending",
)
# Register rows no completeness source covers, each with the reviewed reason it
# may stand without one.  Adding an entry is a reviewed change: the test suite
# pins this mapping exactly.
COVERAGE_EXEMPTIONS: dict[str, str] = {}
# Dispositions that claim the input's behaviour is present in the candidate;
# their identifier lists are checked at the candidate.
_BEHAVIOUR_PRESENT = ("integrated", "re_implemented", "superseded_by")
_SHA_RE = re.compile(r"[0-9a-f]{7,40}")
_NON_CODE_EXCLUDES = (
    ":(exclude)metricguard/memory/**", ":(exclude)*.md", ":(exclude)*.txt",
    ":(exclude)*.json", ":(exclude)*.jsonl", ":(exclude)*.rst",
)
_HASH_COMMENT_SUFFIXES = (".py", ".pyi", ".sh", ".bash", ".yml", ".yaml", ".toml", ".rb", ".cfg")
_SLASH_COMMENT_SUFFIXES = (
    ".go", ".java", ".cs", ".ts", ".tsx", ".js", ".jsx", ".mjs", ".cjs", ".rs", ".kt",
    ".scala", ".swift", ".c", ".cc", ".cpp", ".h", ".hpp", ".groovy", ".dart", ".php",
)

# -- monitor phrasings -------------------------------------------------------
# Exact: the phrase names the accepted commit.
ACCEPTED_HEADING_RE = re.compile(
    r"ACCEPTED as session-8 input #(\d+)\b[^`\n]*?\bat `([0-9a-f]{7,40})`"
)
SUPERSESSION_RE = re.compile(r"\binput #(\d+) is now `([0-9a-f]{7,40})`")
PROVISIONAL_ACCEPT_RE = re.compile(
    r"\blabels (?:final |tip )?`?([0-9a-f]{7,40})`?\s*"
    r"\*\*ACCEPTED_FOR_ROUND1057_CANDIDATE_[A-Z_]+\*\*,?\s*(?:as\s+)?input #(\d+)\b"
)
# Loose: the phrase names the input; the commit is any the line (or, when the
# line names none, its monitor section) names.
ROUND1057_INPUT_RE = re.compile(
    r"\b(?:round1057|ROUND1057) (?:ACCEPTED |CONDITIONAL )?INPUTS? #(\d+)((?: and #\d+)*)"
)
ACCEPTED_SESSION8_RE = re.compile(r"ACCEPTED\W{1,6}session-8 (?:[a-z]+ )?input #(\d+)\b")
TALLY_RE = re.compile(r"\(accepted inputs: (\d+)\)")
STAGED_ACCEPT_RE = re.compile(
    r"\*\*ACCEPTED_FOR_ROUND1057_CANDIDATE_[A-Z_]+\*\*,?\s*as input #(\d+)\b"
)
RECORD_UPDATE_RE = re.compile(r"\bsession-8 input #(\d+) record updated\b")
_BACKTICK_SHA_RE = re.compile(r"`([0-9a-f]{7,40})`")
_BARE_SHA_RE = re.compile(r"\b(?=[0-9a-f]*[a-f])(?=[0-9a-f]*[0-9])([0-9a-f]{7,40})\b")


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

    def occurrences(self, content: str) -> int:
        if not self.word:
            return content.count(self.text)
        return len(re.findall(r"(?<![A-Za-z0-9_])" + re.escape(self.text) + r"(?![A-Za-z0-9_])", content))


def is_comment_only(path: str, content: str) -> bool:
    """A source line that is only a comment (the identifier there is not code)."""
    stripped = content.lstrip()
    if path.endswith(_HASH_COMMENT_SUFFIXES):
        return stripped.startswith("#")
    if path.endswith(_SLASH_COMMENT_SUFFIXES):
        return stripped.startswith(("//", "/*", "*"))
    return False


class Git:
    """Read-only git plumbing against one repository."""

    def __init__(self, repo: Path) -> None:
        self.repo = repo
        self._ancestor: dict[tuple[str, str], bool] = {}
        self._resolved: dict[str, str | None] = {}
        self._counts: dict[tuple[str, Identifier], int] = {}
        self._merge_base: dict[tuple[str, str], str | None] = {}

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

    def merge_base(self, left: str, right: str) -> str | None:
        key = (left, right)
        if key not in self._merge_base:
            result = self.run("merge-base", left, right, check=False)
            self._merge_base[key] = result.stdout.strip() if result.returncode == 0 else None
        return self._merge_base[key]

    def changed_paths(self, old: str, new: str) -> list[str]:
        return [p for p in self.run("diff", "--name-only", old, new).stdout.splitlines() if p]

    def count(self, rev: str, ident: Identifier) -> int:
        """Code occurrences of one identifier at ``rev`` (served from the prefetch cache)."""
        key = (rev, ident)
        if key not in self._counts:
            self.prefetch(rev, [ident])
        return self._counts[key]

    def prefetch(self, rev: str, idents: list[Identifier]) -> None:
        """Count many identifiers with one ``git grep`` per (path, word) group."""
        groups: dict[tuple[str, bool], set[Identifier]] = {}
        for ident in idents:
            if (rev, ident) not in self._counts:
                groups.setdefault((ident.path, ident.word), set()).add(ident)
        for (path, word), members in groups.items():
            self._grep(rev, path, word, sorted(members, key=lambda i: i.text))

    def _grep(self, rev: str, path: str, word: bool, idents: list[Identifier]) -> None:
        found = dict.fromkeys(idents, 0)
        args = ["grep", "-n", "-F", "-I", "--no-color"]
        if word:
            args.append("-w")
        for ident in idents:
            args.extend(["-e", ident.text])
        args.extend([rev, "--", path, *_NON_CODE_EXCLUDES])
        result = self.run(*args, check=False)
        if result.returncode not in (0, 1):
            raise UsageError(f"git grep at {rev} -- {path}: {result.stderr.strip()}")
        prefix = f"{rev}:"
        for line in result.stdout.splitlines():
            body = line[len(prefix):] if line.startswith(prefix) else line
            parts = body.split(":", 2)
            if len(parts) != 3:
                continue
            file_path, _lineno, content = parts
            if is_comment_only(file_path, content):
                continue
            for ident in idents:
                found[ident] += ident.occurrences(content)
        for ident, n in found.items():
            self._counts[(rev, ident)] = n


def is_record_path(path: str) -> bool:
    """A path whose change cannot alter scan behaviour: campaign records and evidence."""
    first = path.split("/", 1)[0]
    return (
        path.endswith(".md")
        or first in ("Reports", "yossi-docs")
        or first.startswith(".s8")
        or first.startswith(".lane")
    )


def normalize_family(family: str) -> str:
    """The family of an accepted.tsv line (its record / engine / tip / final rows fold)."""
    for suffix in ("(record)", "(engine)", "(tip)"):
        family = family.replace(suffix, "")
    return family.replace("-final", "").strip()


def row_key(row: dict[str, Any]) -> str:
    """How a waiver or a report names a row: ``#N``, or the family when unnumbered."""
    number = row.get("input_no")
    if isinstance(number, int) and not isinstance(number, bool):
        return f"#{number}"
    return str(row.get("family") or "?")


@dataclass
class RowResult:
    index: int
    key: str
    input_no: int | None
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
            "index": self.index, "input": self.key, "input_no": self.input_no,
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
    """Ruling and decision ids a ``dropped`` / ``priced`` disposition may cite."""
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


def _parse_identifiers(row: dict[str, Any], result: RowResult) -> tuple[list[Identifier], list[Identifier]] | None:
    try:
        required = [Identifier.parse(x) for x in _identifier_list(row, "required_identifiers")]
        absent = [Identifier.parse(x) for x in _identifier_list(row, "absent_identifiers")]
    except ValueError as exc:
        result.fail(str(exc))
        return None
    return required, absent


def _check_identifiers(
    git: Git, candidate: str, row: dict[str, Any], result: RowResult, *, mandatory: bool
) -> None:
    parsed = _parse_identifiers(row, result)
    if parsed is None:
        return
    required, absent = parsed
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


def _require_commits(git: Git, candidate: str, shas: list[Any], result: RowResult, what: str) -> None:
    for sha in shas:
        if not isinstance(sha, str) or not _SHA_RE.fullmatch(sha):
            result.fail(f"{what} names a malformed commit id {sha!r}")
        elif git.resolve(sha) is None:
            result.fail(f"{what} commit {sha} is not in this repository")
        elif not git.is_ancestor(sha, candidate):
            result.fail(f"{what} commit {sha} is not an ancestor of the candidate")


def _check_union(git: Git, row: dict[str, Any], union: str, tip: str, result: RowResult) -> None:
    """Tie a union to the lane: its required identifiers came in with the lane's line."""
    parsed = _parse_identifiers(row, result)
    if parsed is None:
        return
    required, _absent = parsed
    if not required:
        result.fail("integrated via union needs required_identifiers tying the union to the lane")
        return
    union_sha = git.resolve(union)
    if union_sha is None:
        return  # _require_commits already failed the row
    fork = git.merge_base(tip, union_sha)
    if fork is None:
        result.fail(f"union {union} shares no history with the accepted tip {tip}")
        return
    for ident in required:
        if git.count(tip, ident) == 0:
            result.fail(f"union identifier is not the lane's own (absent at accepted tip {tip}): {ident.label()}")
        if git.count(union_sha, ident) == 0:
            result.fail(f"union {union} does not carry the lane identifier {ident.label()}")
        if git.count(fork, ident):
            result.fail(
                f"lane identifier {ident.label()} predates the lane (present at the fork {fork[:9]}), "
                "so it cannot show the union carries the lane"
            )


def _check_successor(
    git: Git, row: dict[str, Any], head: str, tip: str, shas: list[Any], result: RowResult, what: str
) -> None:
    """A superseding / re-implementing commit must come after the accepted input.

    An ancestor of the accepted head is an EARLIER version of the input (review
    1's blocked head, say) and cannot stand in for the accepted one; and every
    required identifier must be absent where the accepted line and that commit
    fork, so a name the old version already had proves nothing about the new
    behaviour (the same rule as union rows).
    """
    parsed = _parse_identifiers(row, result)
    if parsed is None:
        return
    required, _absent = parsed
    head_sha = git.resolve(head)
    for sha in shas:
        full = git.resolve(sha) if isinstance(sha, str) and _SHA_RE.fullmatch(sha) else None
        if full is None or head_sha is None:
            continue  # _require_commits already failed the row
        if git.is_ancestor(full, head_sha):
            result.fail(
                f"{what} commit {sha} is an ancestor of the accepted head {head}: an earlier "
                "version of the input cannot stand in for the accepted one"
            )
            continue
        fork = git.merge_base(tip, full)
        if fork is None:
            result.fail(f"{what} commit {sha} shares no history with the accepted tip {tip}")
            continue
        for ident in required:
            if git.count(fork, ident):
                result.fail(
                    f"required identifier {ident.label()} is already present where the accepted tip "
                    f"and {sha} fork ({fork[:9]}), so it cannot show {sha} carries the accepted behaviour"
                )


def check_row(
    git: Git, candidate: str, index: int, row: dict[str, Any], ids: set[str]
) -> RowResult:
    disposition = row.get("disposition")
    kind = disposition.get("kind") if isinstance(disposition, dict) else None
    input_no = row.get("input_no")
    result = RowResult(
        index=index,
        key=row_key(row),
        input_no=input_no if isinstance(input_no, int) and not isinstance(input_no, bool) else None,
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
            if not isinstance(merge_sha, str):
                result.fail("integrated via union needs the union sha")
            else:
                _check_union(git, row, merge_sha, tip, result)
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
            _check_successor(git, row, head, tip, shas, result, "re-implementation")
    elif kind == "superseded_by":
        shas = disposition.get("shas")
        if shas is None and disposition.get("sha") is not None:
            shas = [disposition["sha"]]
        if not isinstance(shas, list) or not shas:
            result.fail("superseded_by needs the superseding sha(s)")
        else:
            _require_commits(git, candidate, shas, result, "superseding")
            _check_successor(git, row, head, tip, shas, result, "superseding")
        if not (
            isinstance(disposition.get("equivalence_check"), str)
            and disposition["equivalence_check"]
        ):
            result.fail("superseded_by needs an equivalence_check")
    if kind in _BEHAVIOUR_PRESENT:
        # A union row's identifiers are already mandatory (_check_union); the
        # candidate check below applies to them as to every behaviour row.
        _check_identifiers(git, candidate, row, result, mandatory=kind != "integrated")
    return result


# -- register completeness --------------------------------------------------


@dataclass(frozen=True)
class Claim:
    """One monitor record that input #N was accepted (or re-pointed)."""

    number: int
    line: int
    shas: tuple[str, ...]
    exact: bool


def _line_shas(line: str) -> list[str]:
    shas = _BACKTICK_SHA_RE.findall(line)
    shas += [s for s in _BARE_SHA_RE.findall(line) if s not in shas]
    return shas


def monitor_claims(text: str) -> dict[int, list[Claim]]:
    """Every monitor acceptance / supersession, per input number, in line order."""
    lines = text.splitlines()
    claims: dict[int, list[Claim]] = {}
    section_start = 0

    def add(number: int, lineno: int, shas: list[str], exact: bool) -> None:
        claims.setdefault(number, []).append(Claim(number, lineno, tuple(shas), exact))

    for index, line in enumerate(lines):
        lineno = index + 1
        if line.startswith("#"):
            section_start = index
        for match in ACCEPTED_HEADING_RE.finditer(line):
            add(int(match.group(1)), lineno, [match.group(2)], True)
        for match in SUPERSESSION_RE.finditer(line):
            add(int(match.group(1)), lineno, [match.group(2)], True)
        exact_numbers = set()
        for match in PROVISIONAL_ACCEPT_RE.finditer(line):
            exact_numbers.add(int(match.group(2)))
            add(int(match.group(2)), lineno, [match.group(1)], True)
        loose: list[int] = []
        for match in ROUND1057_INPUT_RE.finditer(line):
            loose.append(int(match.group(1)))
            loose += [int(n) for n in re.findall(r"#(\d+)", match.group(2))]
        loose += [int(m.group(1)) for m in ACCEPTED_SESSION8_RE.finditer(line)]
        loose += [int(m.group(1)) for m in TALLY_RE.finditer(line)]
        loose += [int(m.group(1)) for m in STAGED_ACCEPT_RE.finditer(line)
                  if int(m.group(1)) not in exact_numbers]
        loose += [int(m.group(1)) for m in RECORD_UPDATE_RE.finditer(line)]
        if loose:
            shas = _line_shas(line)
            if not shas:
                shas = [s for earlier in lines[section_start:index] for s in _line_shas(earlier)]
            for number in dict.fromkeys(loose):
                add(number, lineno, shas, False)
    return claims


def _deciding_claim(claims: list[Claim]) -> Claim:
    """The latest record for an input; on one line an exact phrase outranks a loose one."""
    return max(claims, key=lambda c: (c.line, c.exact))


def read_accepted_tsv(path: Path) -> list[dict[str, str]]:
    try:
        lines = path.read_text(encoding="utf-8").splitlines()
    except OSError as exc:
        raise UsageError(f"cannot read accepted-head table {path}: {exc}") from exc
    if not lines or lines[0].split("\t")[:4] != ["row", "input", "family", "head"]:
        raise UsageError(f"{path} is not the accepted-head table (row, input, family, head, note)")
    table = []
    for number, line in enumerate(lines[1:], 2):
        if not line.strip():
            continue
        cells = line.split("\t")
        if len(cells) < 4 or not _SHA_RE.fullmatch(cells[3]):
            raise UsageError(f"{path}:{number} is malformed: {line!r}")
        table.append({"line": str(number), "row": cells[0], "input": cells[1],
                      "family": cells[2], "head": cells[3]})
    return table


def _tip_descends(git: Git, named: str, tip: Any) -> bool:
    named_sha = git.resolve(named)
    tip_sha = git.resolve(tip) if isinstance(tip, str) else None
    return bool(named_sha and tip_sha and git.is_ancestor(named_sha, tip_sha))


def check_completeness(
    git: Git, rows: list[Any], monitor_text: str, monitor_label: str,
    table: list[dict[str, str]], table_label: str,
) -> list[dict[str, Any]]:
    problems: list[dict[str, Any]] = []
    good_rows = [(i, r) for i, r in enumerate(rows) if isinstance(r, dict)]
    covered: set[int] = set()
    by_input: dict[int, list[tuple[int, dict[str, Any]]]] = {}
    for index, row in good_rows:
        number = row.get("input_no")
        if isinstance(number, int) and not isinstance(number, bool):
            by_input.setdefault(number, []).append((index, row))
    for number, members in sorted(by_input.items()):
        if len(members) > 1:
            problems.append({"input": f"#{number}", "tip": "-", "reason": (
                f"{len(members)} register rows claim input #{number} (families "
                + ", ".join(str(r.get("family")) for _, r in members) + ")")})

    for number, claims in sorted(monitor_claims(monitor_text).items()):
        claim = _deciding_claim(claims)
        record = f"{monitor_label}:{claim.line}"
        members = by_input.get(number, [])
        if len(members) != 1:
            problems.append({"input": f"#{number}", "tip": ",".join(claim.shas[:1]) or "-", "reason": (
                f"the monitor accepts #{number} ({record}) but the register has "
                f"{len(members)} rows for it (exactly one required)")})
            continue
        index, row = members[0]
        covered.add(index)
        tip = row.get("accepted_tip")
        resolvable = [s for s in claim.shas if git.resolve(s)]
        if not resolvable:
            reason = f"the monitor record of #{number} ({record}) names no commit in this repository"
        elif any(_tip_descends(git, s, tip) for s in resolvable):
            continue
        elif claim.exact:
            reason = (f"register accepted_tip {tip} does not descend from the monitor's latest "
                      f"named commit {claim.shas[0]} ({record})")
        else:
            reason = (f"register accepted_tip {tip} descends from none of the commits the monitor "
                      f"record of #{number} names ({record}: {', '.join(resolvable[:4])})")
        problems.append({"input": f"#{number}", "tip": str(tip), "reason": reason})

    by_family: dict[str, list[tuple[int, dict[str, Any]]]] = {}
    for index, row in good_rows:
        by_family.setdefault(str(row.get("family")), []).append((index, row))
    for entry in table:
        family = normalize_family(entry["family"])
        where = f"{table_label}:{entry['line']}"
        matches = [(i, r) for i, r in by_family.get(family, [])
                   if _tip_descends(git, entry["head"], r.get("accepted_tip"))]
        if len(matches) != 1:
            problems.append({"input": family, "tip": entry["head"], "reason": (
                f"accepted head {entry['head']} of {entry['input']} {family} ({where}) has "
                f"{len(matches)} register rows of that family descending from it (exactly one required)")})
            continue
        covered.add(matches[0][0])

    for index, row in good_rows:
        if index in covered:
            continue
        key = row_key(row)
        if str(row.get("family")) in COVERAGE_EXEMPTIONS:
            continue
        problems.append({"input": key, "tip": str(row.get("accepted_tip")), "reason": (
            f"register row {key} ({row.get('family')}) is covered by no source (no monitor "
            "acceptance, no accepted-head table line) and is not in COVERAGE_EXEMPTIONS")})
    return problems


# -- waiver -----------------------------------------------------------------


def find_waiver(register: dict[str, Any], waiver_id: str, candidate: str, round_name: str) -> dict[str, Any]:
    """The explicit integration-completeness waiver ``waiver_id`` for this candidate / round."""
    entries = [
        entry for section in ("integration_waivers", "rulings", "decisions")
        for entry in (register.get(section) or [])
        if isinstance(entry, dict) and entry.get("id") == waiver_id
    ]
    if not entries:
        raise UsageError(
            f"waiver refused: {waiver_id!r} is not an id in the register "
            "(MG_INTEGRATION_WAIVER takes a register integration waiver id, never free text)"
        )
    waiver = entries[0]
    if len(entries) > 1:
        raise UsageError(f"waiver refused: {waiver_id!r} names {len(entries)} register entries")
    if waiver.get("waives") != WAIVER_KIND:
        raise UsageError(
            f"waiver refused: register entry {waiver_id!r} does not explicitly waive "
            f"{WAIVER_KIND} (its \"waives\" field is {waiver.get('waives')!r})"
        )
    bound = waiver.get("candidate")
    bound_round = waiver.get("round")
    if bound is None and bound_round is None:
        raise UsageError(f"waiver refused: {waiver_id!r} names neither a candidate SHA nor a round")
    if bound is not None and not (
        isinstance(bound, str) and _SHA_RE.fullmatch(bound) and candidate.startswith(bound)
    ):
        raise UsageError(f"waiver refused: {waiver_id!r} waives candidate {bound!r}, not {candidate}")
    if bound_round is not None and bound_round != round_name:
        raise UsageError(
            f"waiver refused: {waiver_id!r} waives round {bound_round!r}, not {round_name or '(none)'!r}"
        )
    inputs = waiver.get("inputs")
    if not isinstance(inputs, list) or not inputs or not all(isinstance(i, str) and i for i in inputs):
        raise UsageError(f"waiver refused: {waiver_id!r} must list the inputs it waives")
    return waiver


# -- run ----------------------------------------------------------------------


def _sha256(path: Path) -> str:
    return hashlib.sha256(path.read_bytes()).hexdigest()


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


def _counts(results: list[RowResult], rows: list[Any]) -> dict[str, int]:
    numbered = [r for r in results if r.input_no is not None]
    kinds = {r.index: (rows[r.index].get("disposition") or {}).get("kind")
             for r in results if isinstance(rows[r.index], dict)
             and isinstance(rows[r.index].get("disposition"), dict)}
    integrated = sum(1 for r in numbered if r.ok and kinds.get(r.index) == "integrated")
    equivalent = sum(1 for r in numbered if r.ok and kinds.get(r.index) in ("re_implemented", "superseded_by"))
    accounted = sum(1 for r in numbered if r.ok and kinds.get(r.index) in ("dropped", "priced"))
    return {
        "rows": len(results),
        "numbered_inputs": len({r.input_no for r in numbered}),
        "integrated": integrated,
        "equivalent": equivalent,
        "present": integrated + equivalent,
        "dropped_or_priced": accounted,
        "missing": sum(1 for r in numbered if not r.ok),
        "failed": sum(1 for r in results if not r.ok),
    }


def run_check(
    repo: Path, candidate_rev: str, register_path: Path, monitor_path: Path, waiver_id: str,
    table_path: Path | None = None, round_name: str = "",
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
    table_path = table_path or repo / ACCEPTED_TSV_RELATIVE
    table = read_accepted_tsv(table_path)
    waiver = find_waiver(register, waiver_id, candidate, round_name) if waiver_id else None
    ids = register_ids(register)
    git.prefetch(candidate, _behaviour_identifiers(rows))
    results = [
        check_row(git, candidate, i, row, ids) if isinstance(row, dict)
        else RowResult(i, "?", None, "?", "?", "malformed", ok=False, reasons=["row is not an object"])
        for i, row in enumerate(rows)
    ]
    completeness = check_completeness(
        git, rows, monitor_text, monitor_path.name, table, table_path.name
    )
    failing = list(dict.fromkeys([r.key for r in results if not r.ok] + [p["input"] for p in completeness]))
    unwaived = [key for key in failing if waiver is None or key not in waiver["inputs"]]
    if not failing:
        status = "PASS"
    elif not unwaived:
        status = "WAIVED"
    else:
        status = "FAIL"
    counts = _counts(results, rows)
    register_sha = _sha256(register_path)
    outcome = {
        "candidate": candidate,
        "register_sha256": register_sha,
        "rows": [r.as_json() for r in results],
        "completeness_failures": completeness,
        "waiver": waiver_id or None,
        "result": status,
    }
    output_sha = hashlib.sha256(json.dumps(outcome, sort_keys=True).encode()).hexdigest()
    digest = (
        f"{DIGEST_PREFIX} candidate={candidate} output_sha256={output_sha} "
        f"register_sha256={register_sha} "
        + " ".join(f"{name}={value}" for name, value in counts.items())
        + f" completeness_failures={len(completeness)} result={status}"
    )
    return {
        "schema": SCHEMA,
        "candidate": candidate,
        "candidate_rev": candidate_rev,
        "register": str(register_path),
        "register_sha256": register_sha,
        "monitor": str(monitor_path),
        "monitor_sha256": _sha256(monitor_path),
        "accepted_table": str(table_path),
        "accepted_table_sha256": _sha256(table_path),
        "round": round_name or None,
        "result": status,
        "waiver": waiver_id or None,
        "waived_inputs": [k for k in failing if k not in unwaived],
        "unwaived_inputs": unwaived if waiver is not None else [],
        "counts": counts,
        "rows": outcome["rows"],
        "failed_inputs": failing,
        "completeness_failures": completeness,
        "output_sha256": output_sha,
        "digest": digest,
        "checked_at": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()),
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
    if report["waiver"]:
        if report["result"] == "WAIVED":
            lines.append(
                f"WAIVED by register waiver {report['waiver']} for "
                f"{', '.join(report['waived_inputs'])}: the candidate is incomplete and the launch "
                "proceeds only under that waiver."
            )
        else:
            lines.append(
                f"waiver {report['waiver']} does not name {', '.join(report['unwaived_inputs'])}; "
                "the candidate stays refused."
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
        "round": report["round"],
        "result": report["result"],
        "waiver": report["waiver"],
        "waived_inputs": report["waived_inputs"],
        "failed_inputs": report["failed_inputs"],
        "completeness_failures": len(report["completeness_failures"]),
        "counts": report["counts"],
        "register_sha256": report["register_sha256"],
        "monitor_sha256": report["monitor_sha256"],
        "output_sha256": report["output_sha256"],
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
    parser.add_argument("--accepted-tsv", type=Path, default=None,
                        help=f"accepted-head table (default: <repo>/{ACCEPTED_TSV_RELATIVE})")
    parser.add_argument("--repo", type=Path, default=ROOT, help="git repository (default: this checkout)")
    parser.add_argument("--json", dest="json_out", type=Path, default=None, help="write the full report here")
    parser.add_argument("--round-manifest", type=Path, default=None,
                        help="merge the outcome into this ROUND_MANIFEST.json when the gate lets the launch proceed")
    parser.add_argument("--waiver", default="",
                        help="register integration-waiver id (explicit, bound to this candidate or round)")
    parser.add_argument("--round", dest="round_name", default="", help="round name a waiver may be bound to")
    parser.add_argument("--verbose", action="store_true", help="list every row, not only failures")
    args = parser.parse_args(argv)
    repo = args.repo.resolve()
    register = args.register or repo / REGISTER_RELATIVE
    monitor = args.monitor or repo / MONITOR_RELATIVE
    try:
        report = run_check(repo, args.candidate, register, monitor, args.waiver.strip(),
                           args.accepted_tsv, args.round_name.strip())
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
            f"({', '.join(report['failed_inputs'])})",
            file=sys.stderr,
        )
        return 1
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
