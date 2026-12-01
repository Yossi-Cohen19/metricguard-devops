#!/usr/bin/env python3
"""Write a timestamped JSON census of anonymous GitHub repository-page responses.

Exit 0 means that every address has an observation, including failures and
unknowns. Exit 1 means that at least one observation is missing. Exit 2 means
the corpus list could not be read or parsed. The census carries no launch or
exclusion decision.
"""

from __future__ import annotations

import argparse
import hashlib
import json
import re
import ssl
import sys
from collections.abc import Callable
from dataclasses import dataclass
from datetime import UTC, datetime
from http.client import HTTPException, HTTPSConnection
from pathlib import Path
from typing import Literal, TypedDict
from urllib.parse import urljoin

GITHUB_HOST = "github.com"
GITHUB_ORIGIN = f"https://{GITHUB_HOST}"
REPOSITORY_URL = re.compile(
    rf"{re.escape(GITHUB_ORIGIN)}(?P<path>/[A-Za-z0-9-]+/[A-Za-z0-9_.-]+)"
)
REQUEST_TIMEOUT_SECONDS = 5
REQUEST_USER_AGENT = "metricguard-corpus-address-check"
MAX_REDIRECTS = 5
REDIRECT_CODES = frozenset({301, 302, 303, 307, 308})
SCHEMA_VERSION = "metricguard.corpus_address_census.v1"

AddressStatus = Literal["served", "redirected", "not_found", "timed_out", "needs_sign_in", "unknown"]
HTTP_STATUSES: dict[int, AddressStatus] = {
    200: "served",
    401: "needs_sign_in",
    404: "not_found",
    410: "not_found",
}
COUNT_KEYS = ("served", "redirected", "not_found", "timed_out", "needs_sign_in", "unknown", "missing")


@dataclass(frozen=True)
class ProbeResponse:
    """One response from the requested address, before following redirects."""

    status_code: int
    location: str | None = None


# None denotes an omitted observation (e.g. an incomplete recording).
Transport = Callable[[str], ProbeResponse | None]


class AddressResult(TypedDict):
    address: str
    status: AddressStatus | None
    http_status: int | None
    redirect_to: str | None
    reason: str | None


class CensusResult(TypedDict):
    schema_version: str
    corpus_sha256: str
    checked_at: str
    complete: bool
    expected_count: int
    counts: dict[str, int]
    results: list[AddressResult]


def _repository_path(address: str) -> str | None:
    match = REPOSITORY_URL.fullmatch(address)
    if match is None:
        return None
    path = match["path"].removesuffix(".git")
    return path if path.rsplit("/", 1)[1] not in {"", ".", ".."} else None


def probe_github_page(address: str) -> ProbeResponse:
    """Read response headers from the public page, with no auth or auto-follow."""
    path = _repository_path(address)
    if path is None:
        raise ValueError("expected a public GitHub repository URL")
    # Build the verified client context directly to avoid reading SSLKEYLOGFILE.
    context = ssl.SSLContext(ssl.PROTOCOL_TLS_CLIENT)
    if sys.version_info >= (3, 13):
        context.verify_flags |= ssl.VERIFY_X509_PARTIAL_CHAIN | ssl.VERIFY_X509_STRICT
    context.load_default_certs()
    context.set_alpn_protocols(["http/1.1"])
    if context.post_handshake_auth is not None:
        context.post_handshake_auth = True

    connection = HTTPSConnection(GITHUB_HOST, timeout=REQUEST_TIMEOUT_SECONDS, context=context)
    try:
        connection.request("GET", path, headers={"User-Agent": REQUEST_USER_AGENT})
        with connection.getresponse() as response:
            return ProbeResponse(response.status, response.getheader("Location"))
    finally:
        connection.close()


def _result(
    address: str,
    status: AddressStatus | None,
    redirect_to: str | None,
    http_status: int | None = None,
    reason: str | None = None,
) -> AddressResult:
    return {
        "address": address,
        "status": status,
        "http_status": http_status,
        "redirect_to": redirect_to,
        "reason": reason,
    }


def _redirect_url(current: str, location: str) -> str:
    # urljoin discards some whitespace. Reject it before resolving the header.
    if location != location.strip() or not location.isprintable():
        return ""
    try:
        return urljoin(current.removesuffix(".git"), location)
    except ValueError:
        # Malformed location (for example unmatched IPv6 brackets).
        return ""


def _probe(address: str, transport: Transport) -> AddressResult:
    current = address
    seen = {address.removesuffix(".git")}
    for hop in range(MAX_REDIRECTS + 1):
        redirect_to = current if hop else None
        try:
            response = transport(current)
        except TimeoutError:
            return _result(address, "timed_out", redirect_to, reason="timeout")
        except (OSError, HTTPException):
            return _result(address, "unknown", redirect_to, reason="transport_error")

        if response is None:
            return _result(address, None, redirect_to, reason="missing_response")

        code = response.status_code
        if code not in REDIRECT_CODES:
            status = HTTP_STATUSES.get(code, "unknown")
            if status == "served" and redirect_to is not None:
                status = "redirected"
            reason = "unexpected_http_status" if status == "unknown" else None
            return _result(address, status, redirect_to, code, reason)

        if not response.location:
            return _result(address, "unknown", redirect_to, code, "missing_redirect_location")
        target = _redirect_url(current, response.location)
        if target.partition("?")[0].rstrip("/") == f"{GITHUB_ORIGIN}/login":
            return _result(address, "needs_sign_in", redirect_to, code, "sign_in_redirect")
        path = _repository_path(target.removesuffix("/"))
        if path is None:
            return _result(address, "unknown", redirect_to, code, "unsafe_redirect_location")
        page = f"{GITHUB_ORIGIN}{path}"
        if page in seen:
            return _result(address, "unknown", redirect_to, code, "redirect_loop")
        if hop == MAX_REDIRECTS:
            return _result(address, "unknown", redirect_to, code, "redirect_limit")
        seen.add(page)
        current = f"{page}.git"

    raise AssertionError("redirect budget must terminate the probe")


def _read_addresses(corpus: bytes) -> list[str]:
    try:
        text = corpus.decode("utf-8")
    except UnicodeDecodeError as exc:
        raise ValueError("corpus list must be UTF-8") from exc
    if not text:
        raise ValueError("corpus list is empty")
    addresses = text.removesuffix("\n").split("\n")
    addresses = [line.removesuffix("\r") for line in addresses]
    for number, address in enumerate(addresses, 1):
        if _repository_path(address) is None:
            raise ValueError(f"corpus line {number} must be a public GitHub repository URL")
    return addresses


def check_corpus_addresses(
    corpus: bytes, transport: Transport, *, checked_at: datetime | None = None,
) -> CensusResult:
    """Census one ordered corpus and bind its results to the exact input bytes.

    Transport receives the original corpus address, then the normalized clone
    address of each safe redirect if needed. Use an aware observation time when
    replaying a recording. Live runs record the time at the start of the check.
    """
    addresses = _read_addresses(corpus)
    observed_at = checked_at if checked_at is not None else datetime.now(UTC)
    if observed_at.utcoffset() is None:
        raise ValueError("corpus observation time must include a timezone")

    counts = dict.fromkeys(COUNT_KEYS, 0)
    results = []
    for address in addresses:
        row = _probe(address, transport)
        results.append(row)
        status = row["status"]
        counts[status if status is not None else "missing"] += 1

    return {
        "schema_version": SCHEMA_VERSION,
        "corpus_sha256": hashlib.sha256(corpus).hexdigest(),
        "checked_at": observed_at.astimezone(UTC).isoformat(timespec="seconds").replace("+00:00", "Z"),
        "complete": counts["missing"] == 0,
        "expected_count": len(addresses),
        "counts": counts,
        "results": results,
    }


def selected_observations(census: CensusResult, corpus: bytes, selected: set[str]) -> dict[str, AddressResult]:
    """Read canonical observations for a transport preflight without probing again."""
    addresses = _read_addresses(corpus)
    rows = census["results"]
    successful_statuses = {"served": {200}, "redirected": {200}, "not_found": {404, 410}}
    if (census["schema_version"] != SCHEMA_VERSION or census["complete"] is not True
            or census["corpus_sha256"] != hashlib.sha256(corpus).hexdigest()
            or census["expected_count"] != len(addresses)
            or not isinstance(rows, list)
            or any(not isinstance(row, dict) or set(row) !=
                   {"address", "status", "http_status", "redirect_to", "reason"} for row in rows)
            or [row["address"] for row in rows] != addresses or not selected <= set(addresses)
            or any(row["status"] not in COUNT_KEYS[:-1]
                   or (row["status"] in successful_statuses
                       and row["http_status"] not in successful_statuses[row["status"]]) for row in rows)):
        raise ValueError("canonical address census is stale or incomplete for the launcher corpus")
    return {row["address"]: row for row in rows if row["address"] in selected}


def main(argv: list[str] | None = None, *, transport: Transport = probe_github_page) -> int:
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("corpus", type=Path, help="UTF-8 list of GitHub repository URLs, one per line")
    args = parser.parse_args(argv)
    try:
        census = check_corpus_addresses(args.corpus.read_bytes(), transport)
    except (OSError, ValueError) as exc:
        print(f"corpus census refused: {exc}", file=sys.stderr)
        return 2
    print(json.dumps(census, indent=2))
    return 0 if census["complete"] else 1


if __name__ == "__main__":
    raise SystemExit(main())
